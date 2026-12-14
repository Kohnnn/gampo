import { describe, expect, it } from 'vitest'
import {
    analyzeBlackjackMath,
    createFairnessTelemetry,
    createObservatoryCut,
    describeFairnessReplay,
    reconcileMathWithSessionInsights,
    reconcilePracticeCredits,
    simulateBlackjackMath,
} from './index.js'
import { buildSessionInsights } from '../utils/sessionInsights.js'

const cohort = Object.freeze({
    kind: 'synthetic-settled-fixture',
    key: 'retrospective-fixture.v1',
    modelKey: 'blackjack-accounting.v1',
    rulesKey: 'six-deck-h17.v1',
})

const hand = (outcome, stakeCents, grossCents, actions = null) => ({ outcome, stakeCents, grossCents, actions })
const round = (id, hands, dealer = null, sideBets = [], shoeId = `shoe-${id}`) => ({
    cohortKey: cohort.key,
    modelKey: cohort.modelKey,
    rulesKey: cohort.rulesKey,
    roundId: `round-${id}`,
    shoeId,
    hands,
    dealer,
    sideBets,
})
const fixture = (rounds, options = {}) => ({ cohort, coverage: 'complete-within-cut', rounds, ...options })
const settled = fixture([
    round(1, [hand('natural', 100, 250, ['deal'])], { score: 20, bust: false }),
    round(2, [hand('win', 400, 800, ['hit', 'double'])], { score: 23, bust: true }),
    round(3, [hand('loss', 300, 0, ['stand'])], { score: 21, bust: false }),
    round(4, [hand('push', 200, 200, ['stand'])], { score: 18, bust: false }),
    round(5, [hand('bust', 100, 0, ['hit'])]),
    round(6, [hand('surrender', 200, 100, ['surrender'])]),
    round(7, [hand('loss', 100, 0, ['split', 'hit']), hand('win', 100, 200, ['stand'])], { score: 20, bust: false }, [
        { kind: 'insurance', stakeCents: 50, grossCents: 150 },
        { kind: 'perfect-pairs', stakeCents: 50, grossCents: 0 },
        { kind: '21-plus-3', stakeCents: 50, grossCents: 50 },
    ]),
])
const matchedHistory = [
    ['round-1', 100, 150], ['round-2', 400, 400], ['round-3', 300, -300],
    ['round-4', 200, 0], ['round-5', 100, -100], ['round-6', 200, -100], ['round-7', 350, 50],
].map(([roundId, stakeCents, netCents]) => ({ roundId, stakeCents, netCents }))

const reference = expected => ({
    kind: 'prespecified-model', cohortKey: cohort.key, modelKey: cohort.modelKey, rulesKey: cohort.rulesKey, expected,
})

describe('OBS-08 synthetic math lab', () => {
    it('accounts for each settled cent exactly once without averaging round return ratios', () => {
        const result = analyzeBlackjackMath(settled)
        expect(result.cohort).toEqual(cohort)
        expect(result.basis).toBe('observed')
        expect(result.totals).toEqual({ stakeCents: 1650, grossCents: 1750, netCents: 100, rtp: 1750 / 1650 })
        expect(result.rounds).toMatchObject({
            count: 7, outcomes: { natural: 1, win: 1, loss: 1, push: 1, bust: 1, surrender: 1, mixed: 1 },
        })
        expect(result.hands).toMatchObject({
            count: 8, outcomes: { natural: 1, win: 2, loss: 2, push: 1, bust: 1, surrender: 1 },
            totals: { stakeCents: 1500, grossCents: 1550, netCents: 50 },
        })
        expect(result.actions.counts).toMatchObject({ hit: 3, stand: 3, split: 1, double: 1, surrender: 1 })
        expect(result.actions.knownHands).toBe(8)
        expect(result.dealer).toMatchObject({ scores: { 18: 1, 20: 2, 21: 1, 23: 1 }, busts: 1, knownRounds: 5, unknownRounds: 2 })
        expect(result.sideBets).toMatchObject({
            count: 3, totals: { stakeCents: 150, grossCents: 200, netCents: 50, rtp: 200 / 150 },
        })
    })

    it('rejects mixed rule, model, or cohort rows and mismatched theoretical reference keys', () => {
        for (const field of ['rulesKey', 'modelKey', 'cohortKey']) {
            expect(() => analyzeBlackjackMath(fixture([settled.rounds[0], {
                ...settled.rounds[1], [field]: 'different.v2',
            }]))).toThrow()
        }
        expect(() => analyzeBlackjackMath(fixture(settled.rounds, {
            references: { theoretical: { ...reference({ rtp: 0.97 }), rulesKey: 'different.v2' } },
        }))).toThrow()
        const bases = analyzeBlackjackMath(fixture([], {
            references: { nominalRtp: 0.99, effectiveRtp: 0.98, theoretical: reference({ rtp: 0.97 }) },
        })).bases
        expect(bases).toMatchObject({
            nominal: { rtp: 0.99 }, effective: { rtp: 0.98 },
            theoretical: { source: 'prespecified-model', expected: { rtp: 0.97 } }, observed: null,
        })
        expect(bases.unknown).toContain('observed')
    })

    it('does not turn an empty denominator into zero RTP or count one settlement twice', () => {
        const empty = analyzeBlackjackMath(fixture([]))
        expect(empty.totals).toEqual({ stakeCents: 0, grossCents: 0, netCents: 0, rtp: null })
        expect(empty.uncertainty.metrics.rtp).toMatchObject({ status: 'insufficient-evidence', interval: null })
        expect(analyzeBlackjackMath(fixture([settled.rounds[2]])).totals.rtp).toBe(0)
        expect(() => analyzeBlackjackMath(fixture([settled.rounds[0], settled.rounds[0]]))).toThrow()
    })

    it('does not infer from a single correlated shoe, unknown shoe, or partial cut', () => {
        const rows = Array.from({ length: 40 }, (_, i) => round(i, [
            i % 2 ? hand('win', 100, 200) : hand('loss', 300, 0),
        ], { score: 21, bust: false }, [], 'one-shoe'))
        const options = { references: { theoretical: reference({ rtp: 1, naturalRate: 0.05 }) } }
        const clustered = analyzeBlackjackMath(fixture(rows, options))
        expect(clustered.uncertainty.metrics.rtp).toMatchObject({ status: 'insufficient-evidence', shoeCount: 1, interval: null })
        expect(clustered.totals.rtp).toBe(0.5)
        expect(clustered.investigativeFlags).toEqual([])

        for (const result of [
            analyzeBlackjackMath(fixture(rows.map((r, i) => ({ ...r, shoeId: `shoe-${i}` })), { ...options, coverage: 'partial' })),
            analyzeBlackjackMath(fixture(rows.map((r, i) => ({ ...r, shoeId: i ? `shoe-${i}` : null })), options)),
        ]) {
            expect(result.uncertainty.metrics.rtp).toMatchObject({ status: 'insufficient-evidence', interval: null })
            expect(result.investigativeFlags).toEqual([])
        }
    })

    it('estimates with many independent shoes but does not turn sparse natural counts into an alert', () => {
        const rows = Array.from({ length: 80 }, (_, i) => round(i, [
            i === 0 ? hand('natural', 100, 250) : i % 2 ? hand('win', 100, 200) : hand('loss', 100, 0),
        ], { score: 20, bust: false }))
        const result = analyzeBlackjackMath(fixture(rows, {
            references: { theoretical: reference({ rtp: 1, naturalRate: 0.25, dealerBustRate: 0.3, sideRtp: 1 }) },
        }))
        expect(result.uncertainty.metrics.rtp).toMatchObject({ status: 'estimated', shoeCount: 80, effectiveShoeCount: 80 })
        expect(result.uncertainty.metrics.naturalRate).toMatchObject({ status: 'insufficient-evidence', interval: null })
        expect(result.uncertainty.metrics.dealerBustRate.status).toBe('insufficient-evidence')
        expect(result.uncertainty.metrics.sideRtp.status).toBe('insufficient-evidence')
        expect(result.investigativeFlags).toEqual([])
    })

    it('uses effective shoe size, not raw round count, and separates fit flags from nominal rates', () => {
        const rows = Array.from({ length: 80 }, (_, i) => round(i, [
            i < 20 ? hand('win', 100, 200) : hand('loss', 100, 0),
        ]))
        const nominalOnly = analyzeBlackjackMath(fixture(rows, { references: { nominalRtp: 1, effectiveRtp: 1 } }))
        expect(nominalOnly.investigativeFlags).toEqual([])
        const options = { references: { theoretical: reference({ rtp: 1 }) } }
        const compared = analyzeBlackjackMath(fixture(rows, options))
        expect(compared.uncertainty.metrics.rtp).toMatchObject({ status: 'estimated', estimate: 0.5 })
        const { interval } = compared.uncertainty.metrics.rtp
        expect(interval.lower).toBeLessThan(0.5)
        expect(interval.upper).toBeGreaterThan(0.5)
        expect(interval.upper).toBeLessThan(1)
        expect(compared.investigativeFlags).toEqual([{ metric: 'rtp', status: 'investigate', expected: 1, observed: 0.5, interval }])
        const concentrated = analyzeBlackjackMath(fixture([
            ...rows.slice(0, -1), round(79, [hand('loss', 100000, 0)]),
        ], options))
        expect(concentrated.uncertainty.metrics.rtp).toMatchObject({ status: 'insufficient-evidence', shoeCount: 80 })
        expect(concentrated.uncertainty.metrics.rtp.effectiveShoeCount).toBeLessThan(2)
        expect(concentrated.investigativeFlags).toEqual([])
    })

    it('keeps seeded offline simulations separate and emits aggregates, not draw state', () => {
        const options = { seed: 0, rounds: 128, stakeCents: 100 }
        const simulation = simulateBlackjackMath(options)
        expect(simulation).toEqual(simulateBlackjackMath(options))
        expect(simulation.basis).toBe('theoretical')
        expect(simulation.cohort.kind).toBe('synthetic-simulation')
        expect(simulation.bases).toMatchObject({ observed: null, theoretical: { source: 'seeded-monte-carlo' } })
        expect(simulation.rounds.count).toBe(128)
        expect(simulation.totals.stakeCents).toBe(12800)
        expect(simulation.hands.outcomes).not.toEqual(simulateBlackjackMath({ ...options, seed: 1 }).hands.outcomes)
        expect(simulation.investigativeFlags).toEqual([])
        expect(JSON.stringify(simulation)).not.toMatch(/(?:seed|holeCard|drawOrder|shoeId|remainingCards)"\s*:/i)
        expect(() => simulateBlackjackMath({ ...options, rounds: 10001 })).toThrow()
        expect(() => simulateBlackjackMath({ ...options, rounds: 0 })).toThrow()
        expect(() => simulateBlackjackMath({ ...options, seed: 2 ** 32 })).toThrow()
        expect(() => simulateBlackjackMath({ ...options, stakeCents: 101 })).toThrow()
    })

    it('reconciles the same exact settlements to the legacy rounding oracle and detects cancelling row errors', () => {
        const legacy = buildSessionInsights(matchedHistory.map(({ stakeCents, netCents }) => ({
            gameId: 'blackjack', betAmount: stakeCents / 100, profit: netCents / 100,
        })))
        expect(legacy).toMatchObject({ wagered: 16.5, returned: 17.5, profit: 1, realizedRtp: 1.06 })
        expect(reconcileMathWithSessionInsights(settled, matchedHistory, buildSessionInsights)).toMatchObject({
            status: 'matched', legacy: { wagered: legacy.wagered, returned: legacy.returned, profit: legacy.profit, realizedRtp: legacy.realizedRtp },
        })
        const cancelling = matchedHistory.map((row, i) => ({ ...row, netCents: row.netCents + (i === 0 ? 1 : i === 1 ? -1 : 0) }))
        expect(reconcileMathWithSessionInsights(settled, cancelling, buildSessionInsights).status).toBe('mismatch')
        expect(reconcileMathWithSessionInsights(settled, matchedHistory.slice(1), buildSessionInsights).status).toBe('unmatched')
    })
})

const historicalReplay = Object.freeze({
    route: 'provably-fair',
    algorithm: Object.freeze({ name: 'hmac-sha256', version: 'provably-fair-hmac-sha256-v1' }),
    history: 'historical', commitment: 'committed-before', reveal: 'revealed', verification: 'matched',
})
const fallbackAlgorithm = { name: 'hash-to-32', version: 'fair-rng-hash-to-32-v1' }
const fairRngHmac = { name: 'hmac-sha256', version: 'fair-rng-hmac-sha256-v1' }

describe('OBS-09 synthetic fairness provenance', () => {
    it('classifies verified only when route and adjudicated historical evidence agree', () => {
        expect(describeFairnessReplay(historicalReplay)).toMatchObject({
            basis: 'synthetic-classification', status: 'verified', algorithm: historicalReplay.algorithm,
        })
        for (const changes of [
            { history: 'active' }, { commitment: 'missing' }, { reveal: 'not-revealed' },
            { verification: 'mismatch' }, { verification: 'not-checked' }, { algorithm: fairRngHmac },
        ]) {
            expect(describeFairnessReplay({ ...historicalReplay, ...changes }).status).toBe('unavailable')
        }
    })

    it('does not promote HMAC annotation or a route without a commitment to verified', () => {
        expect(describeFairnessReplay({ ...historicalReplay, route: 'fair-rng-sync', algorithm: fairRngHmac })).toMatchObject({
            status: 'deterministic_fallback', algorithm: fallbackAlgorithm,
        })
        const asyncEvidence = { ...historicalReplay, route: 'fair-rng-async', commitment: 'missing' }
        expect(describeFairnessReplay({ ...asyncEvidence, algorithm: fairRngHmac }).status).toBe('unavailable')
        expect(describeFairnessReplay({ ...asyncEvidence, algorithm: fallbackAlgorithm }).status).toBe('deterministic_fallback')
        expect(describeFairnessReplay({ ...asyncEvidence, algorithm: fallbackAlgorithm, verification: 'mismatch' }).status).toBe('unavailable')
    })

    it('drops secret-bearing payloads and rejects non-data fields without evaluating getters', () => {
        const sinks = []
        const telemetry = createFairnessTelemetry(row => { sinks.push(row) })
        const alias = telemetry.openTrace()
        const privateValue = 'private-fixture-sentinel'
        let getterCalls = 0
        const accessor = { get kind() { getterCalls++; return 'round-started' } }
        for (const key of ['serverSeed', 'hiddenHoleCard', 'remainingCards', 'drawOrder', 'token', 'rawRequest', 'privateId']) {
            const payload = { [key]: privateValue }
            expect(telemetry.record({ kind: 'round-started', ...payload }, alias)).toBe(false)
            expect(describeFairnessReplay({ ...historicalReplay, algorithm: { ...historicalReplay.algorithm, ...payload } }).status).toBe('unavailable')
        }
        expect(describeFairnessReplay({ ...historicalReplay, get reveal() { getterCalls++; return 'revealed' } }).status).toBe('unavailable')
        expect(telemetry.record(accessor, alias)).toBe(false)
        expect(telemetry.record({ kind: privateValue }, alias)).toBe(false)
        expect(telemetry.record({ kind: 'round-settled', latencyMs: { token: privateValue } }, alias)).toBe(false)
        expect(telemetry.record({ kind: 'round-started', [Symbol('unexpected')]: privateValue }, alias)).toBe(false)
        expect(getterCalls).toBe(0)
        expect(sinks).toEqual([])
        expect(telemetry.snapshot().dropReasons['invalid-event']).toBe(11)
        expect(JSON.stringify(telemetry.snapshot())).not.toContain(privateValue)
        const rejected = describeFairnessReplay({ ...historicalReplay, rawRequest: privateValue })
        expect(rejected.status).toBe('unavailable')
        expect(JSON.stringify(rejected)).not.toContain(privateValue)
    })
})

describe('OBS-09 bounded local telemetry', () => {
    it('keeps trace linkage local, rejects stale and cross-recorder handles, and evicts old measurements', () => {
        const seen = []
        const telemetry = createFairnessTelemetry(row => { seen.push(row) })
        const oldest = telemetry.openTrace()
        expect(telemetry.record({ kind: 'round-started' }, oldest)).toBe(true)
        expect(telemetry.record({ kind: 'round-settled', latencyMs: 27 }, oldest)).toBe(true)
        expect(seen[0].traceAlias).not.toBeNull()
        expect(seen[1].traceAlias).toBe(seen[0].traceAlias)
        expect(seen[1]).toEqual({ kind: 'round-settled', traceAlias: seen[0].traceAlias, latencyBucket: 3 })
        expect(Object.isFrozen(seen[1])).toBe(true)
        expect(telemetry.snapshot().histograms.settlementLatencyMs.bucketCounts[3]).toBe(1)

        for (let i = 0; i < 32; i++) telemetry.openTrace()
        const foreign = createFairnessTelemetry().openTrace()
        for (const handle of [oldest, foreign, {}]) {
            expect(telemetry.record({ kind: 'round-started' }, handle)).toBe(false)
        }
        expect(telemetry.snapshot().dropReasons['invalid-trace']).toBe(3)
        expect(telemetry.snapshot().gauges.retainedTraceHandles).toBe(32)
        for (let i = 0; i < 70; i++) telemetry.record({ kind: 'storage-error' })
        const snapshot = telemetry.snapshot()
        expect(snapshot.window).toMatchObject({ capacity: 64, size: 64 })
        expect(snapshot.counters).toMatchObject({ 'storage-error': 64, 'round-started': 0, 'diagnostic-drop': 0 })
        expect(snapshot.histograms.settlementLatencyMs.bucketCounts).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
        expect(snapshot.traces.every(row => row.kind === 'storage-error' && row.traceAlias === null)).toBe(true)
    })

    it('keeps blocked rounds, settlement failures, storage errors, and integrity diagnostics separate', () => {
        const telemetry = createFairnessTelemetry()
        for (const kind of ['round-blocked', 'settlement-failed', 'storage-error', 'duplicate-attempt', 'invariant-violation']) {
            expect(telemetry.record({ kind })).toBe(true)
        }
        const snapshot = telemetry.snapshot()
        expect(snapshot.counters).toMatchObject({
            'round-blocked': 1, 'settlement-failed': 1, 'storage-error': 1, 'duplicate-attempt': 1,
            'invariant-violation': 1, 'round-settled': 0, 'diagnostic-drop': 0,
        })
        expect(snapshot.histograms.settlementLatencyMs.bucketCounts).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
    })

    it('buckets inclusive latency bounds and rejects nonfinite, negative, or out-of-window values', () => {
        const telemetry = createFairnessTelemetry()
        for (const latencyMs of [0, 5, 6, 10, 5000, 5001, 60000]) {
            expect(telemetry.record({ kind: 'round-settled', latencyMs })).toBe(true)
        }
        for (const latencyMs of [-1, 0.5, NaN, Infinity, 60001, '5']) {
            expect(telemetry.record({ kind: 'round-settled', latencyMs })).toBe(false)
        }
        const snapshot = telemetry.snapshot()
        expect(snapshot.histograms.settlementLatencyMs).toEqual({
            explicitBoundsMs: [5, 10, 25, 50, 100, 250, 1000, 5000],
            bucketCounts: [2, 2, 0, 0, 0, 0, 0, 1, 2],
        })
        expect(snapshot.counters).toMatchObject({ 'round-settled': 7, 'diagnostic-drop': 6 })
    })

    it('does not consume async capacity for ordinary synchronous sink return values', () => {
        const seen = new Set()
        const telemetry = createFairnessTelemetry(row => seen.add(row))
        for (let i = 0; i < 9; i++) expect(telemetry.record({ kind: 'round-started' })).toBe(true)
        expect(seen.size).toBe(9)
        expect(telemetry.snapshot()).toMatchObject({ dropReasons: { 'sink-busy': 0 }, gauges: { pendingSinkCalls: 0 } })
    })

    it('isolates throwing then getters without evaluating them twice or exposing their errors', () => {
        let reads = 0
        const telemetry = createFairnessTelemetry(() => ({ get then() { reads++; throw new Error('private sink getter') } }))
        expect(telemetry.record({ kind: 'round-started' })).toBe(true)
        expect(reads).toBe(1)
        expect(telemetry.snapshot()).toMatchObject({
            counters: { 'round-started': 1, 'diagnostic-drop': 1 }, dropReasons: { 'sink-failure': 1 }, gauges: { pendingSinkCalls: 0 },
        })
        expect(JSON.stringify(telemetry.snapshot())).not.toContain('private sink getter')
    })

    it('bounds in-flight sinks and does not attribute an evicted async failure to a newer row', async () => {
        const pending = []
        const telemetry = createFairnessTelemetry(() => new Promise((resolve, reject) => { pending.push({ resolve, reject }) }))
        expect(telemetry.record({ kind: 'round-started' })).toBe(true)
        for (let i = 0; i < 64; i++) expect(telemetry.record({ kind: 'storage-error' })).toBe(true)
        expect(pending).toHaveLength(8)
        expect(telemetry.snapshot()).toMatchObject({
            counters: { 'round-started': 0, 'storage-error': 64 },
            dropReasons: { 'sink-busy': 57, 'sink-failure': 0 },
            gauges: { pendingSinkCalls: 8 },
        })
        pending[0].reject(new Error('evicted private failure'))
        pending[1].reject(new Error('retained private failure'))
        for (const call of pending.slice(2)) call.resolve()
        await Promise.resolve()
        await Promise.resolve()
        expect(telemetry.snapshot()).toMatchObject({
            counters: { 'storage-error': 64, 'diagnostic-drop': 58 },
            dropReasons: { 'sink-busy': 57, 'sink-failure': 1 },
            gauges: { pendingSinkCalls: 0 },
        })
    })

    it('preserves canonical synthetic results and credits with telemetry off, on, and failing', async () => {
        const runRound = telemetry => {
            const trace = telemetry?.openTrace()
            const epoch = 'synthetic-epoch'
            const roundId = 'synthetic-round'
            const coverage = 'complete-within-cut'
            const openingCents = 10000
            telemetry?.record({ kind: 'round-started' }, trace)
            const { totals: { stakeCents, grossCents, netCents }, hands: { outcomes } } =
                simulateBlackjackMath({ seed: 123, rounds: 1, stakeCents: 100 })
            const event = (sequence, payload) => ({
                schemaVersion: 1, eventId: `fixture-${sequence}`, source: 'authority', epoch,
                sequence, revision: sequence, clockProvenance: { kind: 'unknown', timestampMs: null }, coverage,
                payload: { kind: 'committed', roundId, stakeCents, ...payload },
            })
            const events = [
                event(1, { milestone: 'accepted-start' }),
                event(2, { milestone: 'settled-result', grossCents }),
            ]
            const cut = createObservatoryCut({ epoch, cutRevision: 2, events })
            const closingCents = openingCents + netCents
            telemetry?.record({ kind: 'round-settled', latencyMs: 42 }, trace)
            telemetry?.record({ kind: 'duplicate-attempt' }, trace)
            const ledger = reconcilePracticeCredits({ cut, openingCents, closingCents, coverage })
            return { stakeCents, grossCents, netCents, outcomes, closingCents, events, ledger }
        }
        const healthyRows = []
        const healthy = createFairnessTelemetry(row => { healthyRows.push(row) })
        const throwing = createFairnessTelemetry(() => { throw new Error('private sync failure') })
        const rejecting = createFairnessTelemetry(() => Promise.reject(new Error('private async failure')))
        const off = runRound(null)
        expect(off.ledger).toMatchObject({ status: 'balanced', residualCents: 0 })
        const on = runRound(healthy)
        expect(on).toEqual(off)
        expect(healthyRows.map(row => row.kind)).toEqual(['round-started', 'round-settled', 'duplicate-attempt'])
        expect(runRound(throwing)).toEqual(off)
        expect(runRound(rejecting)).toEqual(off)
        expect(healthy.snapshot().counters).toMatchObject({
            'round-started': 1, 'round-settled': 1, 'duplicate-attempt': 1, 'diagnostic-drop': 0,
        })
        await Promise.resolve()
        await Promise.resolve()
        for (const failing of [throwing, rejecting]) {
            const snapshot = failing.snapshot()
            expect(snapshot.counters).toMatchObject({ 'round-settled': 1, 'diagnostic-drop': 3 })
            expect(snapshot.gauges.pendingSinkCalls).toBe(0)
            expect(JSON.stringify(snapshot)).not.toContain('private')
        }
    })
})
