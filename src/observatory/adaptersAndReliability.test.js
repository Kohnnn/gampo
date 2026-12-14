import { describe, expect, it } from 'vitest'
import {
    adaptCrossGame, createCrossGameFixtures, CROSS_GAME_CAPABILITIES,
    measureReliabilityBench, runReliabilityBench,
} from './index.js'

const familyTotals = [
    ['table-card', 1900, 1100, 900],
    ['originals', 1000, 400, 300],
    ['slots', 3100, 3900, 600],
    ['cases-inventory', 2000, 1400, 500],
    ['poker', 8000, 3250, 2500],
    ['sportsbook', 3700, 2400, 700],
]

describe('OBS-11 synthetic cross-game adapters', () => {
    it.each(familyTotals)('%s keeps lifecycle, monetary parent, and nonmonetary detail separate', (family, debit, gross, open) => {
        const input = createCrossGameFixtures()[family]
        const output = adaptCrossGame(input)
        expect(output).toMatchObject({ source: 'synthetic', family, totals: {
            acceptedDebitCents: debit, committedGrossCents: gross, openStakeCents: open,
        } })
        expect(output.parents.slice(0, 4).map(({ parentId, status }) => [parentId, status])).toEqual([
            [1, 'terminal'], [2, 'rejected'], [3, 'partial'], [4, 'accepted'],
        ])
        expect(output.parents[2].grossCents).toBeNull()
        expect(output.parents[3].grossCents).toBeNull()
        expect(output.details.some(row => row.parentId === 1)).toBe(true)
        expect(output.details.every(row => !('stakeCents' in row) && !('grossCents' in row))).toBe(true)
        expect(adaptCrossGame({ ...input, records: input.records.toReversed() })).toEqual(output)
    })

    it('counts only paid spins and bonus buys, not free spins or retriggers', () => {
        const { parents, details } = adaptCrossGame(createCrossGameFixtures().slots)
        expect(parents[0]).toMatchObject({ mode: 'bonus-buy', stakeCents: 2000, grossCents: 3900, outcome: 'win' })
        expect(parents[4]).toMatchObject({ mode: 'paid-spin', stakeCents: 500, grossCents: 0, outcome: 'loss' })
        expect(details.filter(row => row.parentId === 1 && row.grain === 'free-spin').map(row => row.state)).toEqual(['resolved', 'resolved'])
        expect(details).toContainEqual(expect.objectContaining({ parentId: 1, grain: 'bonus-chain', state: 'completed' }))
        expect(details).toContainEqual(expect.objectContaining({ parentId: 3, grain: 'bonus-chain', state: 'started' }))
    })

    it('separates aggregate table rounds, paid Plinko balls, and case batches from display rows', () => {
        const fixtures = createCrossGameFixtures()
        const table = adaptCrossGame(fixtures['table-card'])
        expect(table.parents[0]).toMatchObject({ mode: 'round', stakeCents: 1000, grossCents: 1100 })
        expect(table.details.filter(row => row.parentId === 1).map(row => row.grain).sort()).toEqual(['hand', 'hand', 'side-bet'])
        const originals = adaptCrossGame(fixtures.originals)
        expect(originals.parents[0]).toMatchObject({ mode: 'plinko-ball', stakeCents: 700, grossCents: 400 })
        expect(originals.parents[3]).toMatchObject({ mode: 'plinko-ball', status: 'accepted' })
        expect(originals.details).toContainEqual(expect.objectContaining({ parentId: 1, grain: 'ball', state: 'landed' }))
        const inventory = adaptCrossGame(fixtures['cases-inventory'])
        expect(inventory.parents[0]).toMatchObject({ mode: 'batch', stakeCents: 1500, grossCents: 1400 })
        expect(inventory.details.filter(row => row.parentId === 1).map(({ grain, state }) => [grain, state])).toEqual([
            ['item', 'revealed'], ['item', 'revealed'],
        ])
    })

    it('does not turn poker hands or Sportsbook legs and combinations into wallet effects', () => {
        const fixtures = createCrossGameFixtures()
        const poker = adaptCrossGame(fixtures.poker)
        expect(poker.parents[0]).toMatchObject({ mode: 'cash', stakeCents: 5000, grossCents: 2000, outcome: 'cashout' })
        expect(poker.details).toContainEqual(expect.objectContaining({ parentId: 1, grain: 'hand', state: 'resolved' }))
        expect(poker.parents[4]).toMatchObject({ mode: 'tournament', stakeCents: 500, grossCents: 1250, outcome: 'prize' })
        const books = adaptCrossGame(fixtures.sportsbook)
        expect(books.parents[0]).toMatchObject({ mode: 'system-2', stakeCents: 1700, grossCents: 1900 })
        expect(books.details.filter(row => row.parentId === 1).map(row => row.grain).sort()).toEqual([
            'combination', 'combination', 'combination', 'leg', 'leg', 'leg',
        ])
        expect(books.parents[4]).toMatchObject({ mode: 'single', stakeCents: 1000, grossCents: 200, outcome: 'cashout' })
        expect(books.parents[5]).toMatchObject({ mode: 'multi', stakeCents: 300, grossCents: 300, outcome: 'void' })
    })

    it('does not count an identical delivery twice and rejects a conflicting replay', () => {
        const input = createCrossGameFixtures().slots
        const output = adaptCrossGame(input)
        expect(output.replayCount).toBe(1)
        const accepted = input.records.find(row => row.kind === 'accepted')
        expect(() => adaptCrossGame({ ...input, records: [...input.records, { ...accepted, stakeCents: 1 }] })).toThrow(TypeError)
        expect(() => adaptCrossGame({ ...input, records: [...input.records, { ...accepted, eventId: 99_999 }] })).toThrow(TypeError)
    })

    it('refuses a second terminal effect and a terminal or detail without its accepted parent', () => {
        const input = createCrossGameFixtures().slots
        const terminal = input.records.find(row => row.kind === 'terminal')
        const detail = input.records.find(row => row.kind === 'detail')
        const tail = { eventId: 100_000, sequence: 100_000 }
        const project = row => adaptCrossGame({ ...input, records: [...input.records, { ...row, ...tail }] })
        expect(() => project(terminal)).toThrow(TypeError)
        expect(() => project({ ...terminal, parentId: 100_000 })).toThrow(TypeError)
        expect(() => project({ ...detail, parentId: 100_000 })).toThrow(TypeError)
        const settledDetail = input.records.find(row => row.kind === 'detail' && row.parentId === terminal.parentId)
        expect(() => project(settledDetail)).toThrow(TypeError)
    })

    it('rejects chain completion with an open free spin, a second ball, and a tournament top-up', () => {
        const fixtures = createCrossGameFixtures()
        const append = (input, row) => adaptCrossGame({
            ...input, records: [...input.records, { ...row, eventId: 99_999, sequence: 99_999 }],
        })
        const chain = fixtures.slots.records.find(row => row.kind === 'detail' && row.parentId === 3 && row.grain === 'bonus-chain')
        expect(() => append(fixtures.slots, { ...chain, state: 'completed' })).toThrow(/transition/)

        const ball = fixtures.originals.records.find(row => row.kind === 'detail' && row.parentId === 1 && row.grain === 'ball')
        const originals = { ...fixtures.originals, records: fixtures.originals.records.filter(row => row.parentId === 1 && row.kind !== 'terminal') }
        expect(() => append(originals, { ...ball, detailId: ball.detailId + 1 })).toThrow(/transition/)

        const tournament = { ...fixtures.poker, records: fixtures.poker.records.filter(row => row.parentId === 5 && row.kind === 'accepted') }
        expect(() => append(tournament, { kind: 'top-up', parentId: 5, stakeCents: 100 })).toThrow(/transition/)
    })

    it('rejects a second leg on a single ticket and cash-out after a losing leg', () => {
        const fixture = createCrossGameFixtures().sportsbook
        const records = fixture.records.filter(row => row.parentId === 5 && row.kind !== 'terminal')
        const leg = records.find(row => row.kind === 'detail' && row.grain === 'leg')
        const extra = { eventId: 99_998, sequence: 99_998 }
        expect(() => adaptCrossGame({ ...fixture, records: [...records, { ...leg, ...extra, detailId: leg.detailId + 1 }] })).toThrow(/transition/)
        const terminal = { kind: 'terminal', eventId: 99_999, sequence: 99_999, parentId: 5, outcome: 'cashout', grossCents: 200 }
        expect(() => adaptCrossGame({ ...fixture, records: [...records, { ...leg, ...extra, state: 'lost' }, terminal] })).toThrow(/transition/)
    })

    it('fails closed on unsanctioned sources and never returns details with monetary or private data', () => {
        const input = createCrossGameFixtures()['cases-inventory']
        const detail = input.records.find(row => row.kind === 'detail')
        const canary = 'obs-private-canary-hidden-draw'
        expect(() => adaptCrossGame({ ...input, source: 'authority' })).toThrow(TypeError)
        const project = extra => adaptCrossGame({
            ...input,
            records: input.records.map(row => row === detail ? { ...row, ...extra } : row),
        })
        expect(() => project({ stakeCents: 900 })).toThrow(TypeError)
        expect(() => project({ grossCents: 1200 })).toThrow(TypeError)
        expect(() => project({ hiddenDraw: canary })).toThrow('Invalid synthetic cross-game input')
        const hostile = new Proxy(input, { ownKeys() { throw new Error(canary) } })
        expect(() => adaptCrossGame(hostile)).toThrow('Invalid synthetic cross-game input')
        expect(Object.keys(CROSS_GAME_CAPABILITIES).sort()).toEqual(familyTotals.map(([family]) => family).sort())
    })
})

const storageCases = [
    ['current', 'current', 'not-attempted', 'checkpoint'],
    ['absent', 'absent', 'stored', 'source-rebuild'],
    ['quota', 'stale-checkpoint', 'quota', 'source-rebuild'],
    ['writeFailure', 'stale-checkpoint', 'write-failed', 'source-rebuild'],
    ['readFailure', 'read-failed', 'not-attempted', 'source-rebuild'],
    ['corrupt', 'corrupt', 'stored', 'source-rebuild'],
    ['unavailable', 'unavailable', 'not-attempted', 'source-rebuild'],
    ['legacy', 'legacy', 'upgraded', 'source-rebuild'],
    ['unsupported', 'unsupported-version', 'not-attempted', 'source-rebuild'],
    ['stale', 'stale-checkpoint', 'stored', 'source-rebuild'],
    ['checkpointMismatch', 'checkpoint-mismatch', 'stored', 'source-rebuild'],
    ['retained', 'absent', 'stored', 'source-rebuild'],
    ['retentionBlocked', 'absent', 'retention-blocked', 'source-rebuild'],
]
const authorityEventIds = [
    'accepted-settled', 'settled-settled', 'accepted-open', 'stage-open', 'rejected-attempt', 'command-grant',
]

describe('OBS-12 disposable Observatory reliability', () => {
    const run = runReliabilityBench()

    it.each(storageCases)('%s reports its recovery path without losing authoritative evidence', (key, read, write, recovery) => {
        expect(run.storeVersion).toBe(2)
        expect(run.storage[key]).toMatchObject({ read, write, recovery, snapshot: {
            cutRevision: 6, authorityEventIds, openRoundIds: ['round-open'],
            reconciliation: {
                status: 'balanced', residualCents: 0, expectedClosingCents: 1055,
                totals: { acceptedDebitCents: 150, committedGrossCents: 180, grantCents: 25 },
            },
        } })
    })

    it('preserves checkpoints after write refusals, upgrades legacy data, and prunes only optional material', () => {
        for (const key of ['quota', 'writeFailure', 'unsupported']) {
            expect(run.storage[key].priorCheckpointPreserved).toBe(true)
        }
        expect(run.storage.legacy.snapshot.legacyEventIds).toContain('legacy-wallet')
        expect(run.storage.legacyReload).toMatchObject({
            read: 'current', write: 'not-attempted', recovery: 'checkpoint',
            priorCheckpointPreserved: true, snapshot: run.storage.legacy.snapshot,
        })
        expect(run.storage.retained.snapshot.diagnosticEventIds).toEqual(['diagnostic-2'])
        expect(run.storage.retainedReload).toMatchObject({ recovery: 'checkpoint', snapshot: run.storage.retained.snapshot })
        expect(run.storage.unverified).toMatchObject({
            read: 'unverified-checkpoint', write: 'not-attempted', recovery: 'none', snapshot: null,
        })
        expect(run.storage.retentionBlocked.snapshot.authorityEventIds).toEqual(authorityEventIds)
        expect(run.storage.retentionBlocked.snapshot.openRoundIds).toEqual(['round-open'])
        expect(run.storage.retentionBlocked.snapshot.diagnosticEventIds).toEqual(['diagnostic-1', 'diagnostic-2'])
    })

    it('distinguishes harmless delivery order and duplicates from conflicting event order', () => {
        const canonical = run.storage.current.snapshot
        expect(run.delivery.outOfOrder).toEqual(canonical)
        expect(run.delivery.duplicate).toEqual(canonical)
        expect(run.delivery.conflicting).toBe('rejected')
        expect(run.delivery.invalidOrder).toBe('rejected')
    })

    it('isolates disposable profiles and makes no concurrent-tab coordination claim', () => {
        for (const pair of [run.isolation.profiles, run.isolation.tabs]) {
            expect(pair.first).toMatchObject({ cutRevision: 6, openRoundIds: ['round-open'] })
            expect(pair.second).toMatchObject({ cutRevision: 7, openRoundIds: [] })
        }
        expect(run.isolation.profiles.secondWasAbsent).toBe(true)
        expect(run.isolation.tabs.coordination).toBe('not-modeled')
    })

    it('keeps authoritative observations identical when telemetry is off, on, or the local sink throws', () => {
        const { off, on, throwing, parity } = run.telemetry
        expect(parity).toBe(true)
        expect(off).toMatchObject({ recorded: 0, deliveries: 0, sinkFailures: 0 })
        expect(on).toMatchObject({ recorded: 3, deliveries: 3, sinkFailures: 0 })
        expect(throwing).toMatchObject({ recorded: 3, deliveries: 3, sinkFailures: 3 })
        expect(on.authority).toEqual(off.authority)
        expect(throwing.authority).toEqual(off.authority)
    })

    it('rejects private fields and keeps injected canaries out of local outputs, with no external sink', () => {
        expect(run.privacy).toMatchObject({ externalSink: 'none', leakCount: 0, rejections: {
            adapterToken: true,
            cutSeed: true,
            diagnosticError: true,
            explorerHoleCard: true,
            explorerDrawOrder: true,
            explorerEarlyReveal: true,
            incidentRawError: true,
            dashboardPrivatePath: true,
            mathSeed: true,
            protectionToken: true,
            replayToken: true,
            telemetryToken: true,
        } })
        expect(run.privacy.checkedSurfaces).toEqual(expect.arrayContaining([
            'cross-game-adapters', 'cut-page', 'dashboard-json', 'incident-console', 'telemetry-snapshot',
            'telemetry-memory-sink', 'telemetry-throwing-sink', 'storage-outcomes',
        ]))
        expect(JSON.stringify(run)).not.toContain('obs-private-canary-')
    })

    it('samples separate read, project, and reconcile phases on all three sizes and excludes warmups', () => {
        const times = [0, 100, 200, 300, 310, 311, 313, 316, 320, 324, 329, 335]
        let calls = 0
        const measured = measureReliabilityBench({
            nowMs: () => times[calls % times.length] + Math.floor(calls++ / times.length) * 400,
            warmups: 1,
            samples: 2,
        })
        expect(measured).toEqual({ warmups: 1, samples: 2, sizes: [100, 1000, 5000].map(records => ({
            records, read: { p50Ms: 1, p95Ms: 4 }, project: { p50Ms: 2, p95Ms: 5 }, reconcile: { p50Ms: 3, p95Ms: 6 },
        })) })
        expect(calls).toBe(36)
    })

    it('refuses an invalid timer rather than publishing impossible percentiles', () => {
        let ticks = 0
        expect(() => measureReliabilityBench({ nowMs: () => --ticks, warmups: 0, samples: 1 })).toThrow()
        expect(() => measureReliabilityBench({ nowMs: () => Number.NaN, warmups: 0, samples: 1 })).toThrow()
    })
})
