// @ts-check
import { buildBlackjackExplorer } from './blackjackExplorer.js'
import { adaptCrossGame, createCrossGameFixtures, CROSS_GAME_CAPABILITIES } from './crossGameAdapters.js'
import { buildObservatoryDashboard } from './dashboardModel.js'
import { exactKeys, identifier, record, safeInteger } from './eventTaxonomy.js'
import { createFairnessTelemetry, describeFairnessReplay } from './fairnessTelemetry.js'
import { classifyIntegrityIncidents } from './incidentConsole.js'
import { analyzeBlackjackMath, simulateBlackjackMath } from './mathLab.js'
import { OBSERVATORY_METRIC_REGISTRY } from './metricRegistry.js'
import { buildPersonalProtection } from './personalProtection.js'
import { createObservatoryCut } from './projections.js'
import { reconcilePracticeCredits } from './reconciliation.js'
import { OBSERVATORY_SCHEMA_VERSION } from './schema.js'

/** @typedef {ReturnType<typeof createObservatoryCut>} Cut */
/** @typedef {Parameters<typeof createObservatoryCut>[0]} CutInput */
/** @typedef {import('./schema.js').ObservatoryEvent} Event */
/** @typedef {import('./schema.js').AuthorityEvent} AuthorityEvent */
/** @typedef {Omit<Parameters<typeof reconcilePracticeCredits>[0], 'cut'>} Reconciliation */
/** @typedef {ReturnType<typeof createStore>} Store */
/** @typedef {{source: CutInput, balances: Reconciliation}} Fixture */

const storeVersion = 2
const complete = 'complete-within-cut'
const epoch = 'fixture-epoch'
const profile = 'fixture-profile'
const sizes = [100, 1_000, 5_000]
const checkpointKeys = ['version', 'epoch', 'cutRevision', 'events']
const canaries = {
    seed: 'obs-private-canary-seed',
    hole: 'obs-private-canary-hole',
    draws: 'obs-private-canary-draws',
    token: 'obs-private-canary-token',
    path: '/private/obs-private-canary-path',
    error: 'obs-private-canary-error',
}

/** @param {string} eventId @param {number} sequence @param {AuthorityEvent['payload']} payload @returns {AuthorityEvent} */
function authority(eventId, sequence, payload) {
    return { schemaVersion: OBSERVATORY_SCHEMA_VERSION, source: 'authority', eventId, epoch, sequence, revision: sequence,
        clockProvenance: { kind: 'synthetic', timestampMs: sequence * 100 }, coverage: complete, payload }
}

/** @param {string} eventId @param {number} sequence @param {string} roundId @param {number} stakeCents */
function accepted(eventId, sequence, roundId, stakeCents) {
    return authority(eventId, sequence, { kind: 'committed', milestone: 'accepted-start', roundId, stakeCents })
}

/** @param {string} eventId @param {number} sequence @param {string} roundId @param {number} stakeCents @param {number} grossCents */
function settled(eventId, sequence, roundId, stakeCents, grossCents) {
    return authority(eventId, sequence, { kind: 'committed', milestone: 'settled-result', roundId, stakeCents, grossCents })
}

/** @param {Event['source']} source @param {string} eventId @param {number} timestampMs */
function unscoped(source, eventId, timestampMs) {
    return { schemaVersion: OBSERVATORY_SCHEMA_VERSION, source, eventId, epoch: null, sequence: null, revision: null,
        clockProvenance: { kind: 'synthetic', timestampMs }, coverage: 'partial' }
}

class FixtureQuotaError extends Error {}

/** Single replacement of a serialized checkpoint per profile; sizes are string code units, not browser quota.
 * @param {{quota?: number, fault?: 'read'|'write'}} [options]
 */
function createStore({ quota = Infinity, fault } = {}) {
    /** @type {Map<string, string>} */
    const profiles = new Map()
    return {
        /** @param {string} key @param {string} raw */
        seed(key, raw) { profiles.set(key, raw) },
        /** @param {string} key */
        peek(key) { return profiles.get(key) },
        /** @param {string} key */
        read(key) {
            if (fault === 'read') throw new Error(`${canaries.error}: ${canaries.path}`)
            return profiles.get(key)
        },
        /** @param {string} key @param {string} raw */
        write(key, raw) {
            if (raw.length > quota) throw new FixtureQuotaError('Fixture checkpoint quota')
            if (fault === 'write') throw new Error(`${canaries.error}: ${canaries.path}`)
            profiles.set(key, raw)
        },
    }
}

/** @param {CutInput} input */
function encodeCheckpoint({ epoch, cutRevision, events }) {
    return JSON.stringify({ version: storeVersion, epoch, cutRevision, events })
}

/** @param {Store|null} store @param {string} key */
function readCheckpoint(store, key) {
    if (!store) return /** @type {const} */ ({ kind: 'unavailable' })
    let raw
    try {
        raw = store.read(key)
    } catch {
        return /** @type {const} */ ({ kind: 'read-failed' })
    }
    if (raw === undefined) return /** @type {const} */ ({ kind: 'absent' })
    try {
        const value = record(JSON.parse(raw))
        const version = safeInteger(value.version)
        if (version === storeVersion) {
            exactKeys(value, checkpointKeys)
            if (!Array.isArray(value.events)) throw new TypeError('Invalid fixture checkpoint')
            return /** @type {const} */ ({ kind: 'current', input: {
                epoch: identifier(value.epoch), cutRevision: safeInteger(value.cutRevision), events: /** @type {unknown[]} */ (value.events),
            } })
        }
        if (version !== 1) return /** @type {const} */ ({ kind: 'unsupported-version' })
        exactKeys(value, ['version', 'wallet'])
        if (!Array.isArray(value.wallet)) throw new TypeError('Invalid legacy fixture')
        /** @type {unknown[]} */
        const rows = value.wallet
        const events = rows.map(input => {
            const row = record(input)
            exactKeys(row, ['id', 'amountCents'])
            const eventId = identifier(row.id)
            const amountCents = row.amountCents === null ? null : safeInteger(row.amountCents, true)
            return { ...unscoped('legacy-wallet', eventId, 0), clockProvenance: { kind: 'unknown', timestampMs: null },
                payload: { rowId: eventId, amountCents } }
        })
        return /** @type {const} */ ({ kind: 'legacy', events })
    } catch {
        // Malformed JSON and bad legacy shapes can contain private input in their errors.
        return /** @type {const} */ ({ kind: 'corrupt' })
    }
}

/** @param {Cut} cut @param {number} maxRecords */
function retain(cut, maxRecords) {
    const { authority, legacyWallet, legacyGame, diagnostics } = cut.streams
    const diagnosticCapacity = maxRecords - authority.length - legacyWallet.length - legacyGame.length
    if (diagnosticCapacity < 0) return null
    if (diagnosticCapacity >= diagnostics.length) return cut
    // Only non-authoritative diagnostics can be evicted. Unknown diagnostic time
    // sorts oldest; canonical event order breaks a tie without a runtime clock.
    const newest = [...diagnostics].sort((a, b) => (b.clockProvenance.timestampMs ?? -1) - (a.clockProvenance.timestampMs ?? -1))
    return createObservatoryCut({ epoch: cut.epoch, cutRevision: cut.cutRevision,
        events: [...authority, ...legacyWallet, ...legacyGame, ...newest.slice(0, diagnosticCapacity)] })
}

/** @param {Cut} cut */
function checkpointPayload(cut) {
    const { authority, legacyWallet, legacyGame, diagnostics } = cut.streams
    return { epoch: cut.epoch, cutRevision: cut.cutRevision, events: [...authority, ...legacyWallet, ...legacyGame, ...diagnostics] }
}

/** @param {Cut} cut @param {Reconciliation} balances */
function snapshot(cut, balances) {
    return Object.freeze({
        cutRevision: cut.cutRevision,
        authorityEventIds: Object.freeze(cut.streams.authority.map(({ eventId }) => eventId)),
        openRoundIds: Object.freeze(cut.rounds.filter(({ accepted, settled }) => accepted && !settled).map(({ roundId }) => roundId)),
        diagnosticEventIds: Object.freeze(cut.streams.diagnostics.map(({ eventId }) => eventId)),
        legacyEventIds: Object.freeze([...cut.streams.legacyWallet, ...cut.streams.legacyGame].map(({ eventId }) => eventId)),
        reconciliation: reconcilePracticeCredits({ cut, ...balances }),
    })
}

/** @param {unknown} a @param {unknown} b */
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** A checkpoint is disposable and never evidence that a source is complete.
 * @param {Store|null} store @param {string} key @param {Fixture|null} fixture @param {number} [maxRecords]
 */
function recover(store, key, fixture, maxRecords = Infinity) {
    const previous = store?.peek(key)
    const saved = readCheckpoint(store, key)
    /** @type {typeof saved.kind|'stale-checkpoint'|'checkpoint-mismatch'|'unverified-checkpoint'} */
    let read = saved.kind
    /** @type {'not-attempted'|'stored'|'upgraded'|'quota'|'write-failed'|'retention-blocked'} */
    let write = 'not-attempted'
    /** @type {'source-rebuild'|'checkpoint'|'none'} */
    let recovery = 'none'
    /** @type {ReturnType<typeof snapshot>|null} */
    let view = null
    if (!fixture) {
        if (saved.kind === 'current') read = 'unverified-checkpoint'
    } else {
        const { source, balances } = fixture
        let rebuilt = createObservatoryCut(source)
        let cached = null
        if (saved.kind === 'current') {
            const { epoch, cutRevision } = saved.input
            if (epoch !== rebuilt.epoch || cutRevision !== rebuilt.cutRevision) read = 'stale-checkpoint'
            if (epoch === rebuilt.epoch && cutRevision <= rebuilt.cutRevision) {
                try {
                    cached = createObservatoryCut(saved.input)
                } catch {
                    read = 'corrupt'
                }
            }
        }
        // Validated legacy evidence can survive an upgrade/rebuild, but stays
        // unscoped and is never used for authority, reconciliation, or completeness.
        const legacy = saved.kind === 'legacy' ? saved.events
            : cached && (cached.streams.legacyWallet.length || cached.streams.legacyGame.length)
                ? [...cached.streams.legacyWallet, ...cached.streams.legacyGame] : null
        if (legacy?.length) {
            try {
                rebuilt = createObservatoryCut({ ...source, events: [...source.events, ...legacy] })
            } catch {
                read = 'corrupt'
            }
        }
        const retained = retain(rebuilt, maxRecords)
        let cut = retained ?? rebuilt
        recovery = 'source-rebuild'
        if (read === 'current' && cached) {
            if (retained && equal(cached.streams, retained.streams)) {
                cut = cached
                recovery = 'checkpoint'
            } else read = 'checkpoint-mismatch'
        }
        if (store && read !== 'current' && read !== 'read-failed' && read !== 'unsupported-version') {
            if (!retained) write = 'retention-blocked'
            else {
                try {
                    store.write(key, encodeCheckpoint(checkpointPayload(retained)))
                    write = read === 'legacy' ? 'upgraded' : 'stored'
                } catch (error) {
                    write = error instanceof FixtureQuotaError ? 'quota' : 'write-failed'
                }
            }
        }
        view = snapshot(cut, balances)
    }
    return Object.freeze({ read, write, recovery,
        priorCheckpointPreserved: previous !== undefined && previous === store?.peek(key), snapshot: view })
}

/** @param {number} cutRevision @param {number} closingCents @returns {Reconciliation} */
function balancesAt(cutRevision, closingCents) {
    return { openingCents: 1000, closingCents, coverage: complete,
        commandEffects: [{ epoch, cutRevision, eventId: 'command-grant', kind: 'grant', amountCents: 25 }] }
}

/** @param {CutInput} source @param {Reconciliation} balances */
function projectSnapshot(source, balances) {
    return snapshot(createObservatoryCut(source), balances)
}

/** @param {() => unknown} operation */
function evaluate(operation) {
    try {
        return { kind: /** @type {const} */ ('returned'), output: operation() }
    } catch (error) {
        // Scan the actual diagnostic before discarding it; never return the canaries.
        return { kind: /** @type {const} */ ('rejected'), diagnostic: error instanceof Error ? error.message : error }
    }
}

/** @param {string} raw @param {Parameters<typeof createStore>[0]} [options] */
function seededStore(raw, options) {
    const store = createStore(options)
    store.seed(profile, raw)
    return store
}

function fixture() {
    const debit = accepted('accepted-settled', 1, 'round-settled', 100)
    const terminal = settled('settled-settled', 2, 'round-settled', 100, 180)
    const open = accepted('accepted-open', 3, 'round-open', 50)
    const stage = authority('stage-open', 4, { kind: 'committed', milestone: 'stage' })
    const rejected = authority('rejected-attempt', 5, { kind: 'rejected' })
    const grant = authority('command-grant', 6, { kind: 'committed', milestone: 'command-final' })
    const events = [debit, terminal, open, stage, rejected, grant,
        { ...unscoped('diagnostic', 'diagnostic-1', 100), payload: { code: 'source-unavailable' } },
        { ...unscoped('diagnostic', 'diagnostic-2', 200), payload: { code: 'projection-failed' } }]
    const source = { epoch, cutRevision: 6, events }
    const primary = { source, balances: balancesAt(6, 1055) }
    const advanced = { source: { epoch, cutRevision: 7, events: [...events, settled('settled-open', 7, 'round-open', 50, 75)] },
        balances: balancesAt(7, 1130) }
    const stale = encodeCheckpoint({ epoch, cutRevision: 5, events: [debit, terminal, open, stage, rejected] })
    return { primary, advanced, stale, debit, terminal }
}

/** @param {ReturnType<typeof fixture>} facts */
function exerciseStore({ primary, advanced, stale, debit, terminal }) {
    const { source, balances } = primary
    const current = encodeCheckpoint(source)
    const conflictingDebit = accepted(debit.eventId, 1, 'round-settled', 101)
    const mismatch = encodeCheckpoint({ ...source, events: [conflictingDebit, ...source.events.slice(1)] })
    const retainedStore = createStore()
    const retained = recover(retainedStore, profile, primary, 7)
    const legacyStore = seededStore(JSON.stringify({ version: 1, wallet: [{ id: 'legacy-wallet', amountCents: 350 }] }))
    const legacy = recover(legacyStore, profile, primary)
    const storage = Object.freeze({
        current: recover(seededStore(current), profile, primary),
        absent: recover(createStore(), profile, primary),
        quota: recover(seededStore(stale, { quota: stale.length }), profile, primary),
        writeFailure: recover(seededStore(stale, { fault: 'write' }), profile, primary),
        readFailure: recover(seededStore(current, { fault: 'read' }), profile, primary),
        corrupt: recover(seededStore(`{"version":2,"broken":"${canaries.error}`), profile, primary),
        unavailable: recover(null, profile, primary),
        legacy,
        legacyReload: recover(legacyStore, profile, primary),
        unsupported: recover(seededStore('{"version":3}'), profile, primary),
        stale: recover(seededStore(stale), profile, primary),
        checkpointMismatch: recover(seededStore(mismatch), profile, primary),
        retained,
        retainedReload: recover(retainedStore, profile, primary, 7),
        retentionBlocked: recover(createStore(), profile, primary, 5),
        unverified: recover(seededStore(current), profile, null),
    })
    const reversed = [...source.events].reverse()
    const conflicting = evaluate(() => projectSnapshot({ ...source, events: [...source.events, conflictingDebit] }, balances))
    const invalidTerminal = { ...terminal, sequence: 0 }
    const invalidOrder = evaluate(() => projectSnapshot({ ...source, events: [debit, invalidTerminal, ...source.events.slice(2)] }, balances))
    const delivery = Object.freeze({
        outOfOrder: projectSnapshot({ ...source, events: reversed }, balances),
        duplicate: projectSnapshot({ ...source, events: [debit, ...reversed, terminal] }, balances),
        conflicting: conflicting.kind,
        invalidOrder: invalidOrder.kind,
    })

    // Same epoch and event aliases across profiles must not give one profile the other's checkpoint.
    const sharedStore = seededStore(current)
    const secondKey = 'fixture-other-profile'
    const secondWasAbsent = sharedStore.read(secondKey) === undefined
    const second = recover(sharedStore, secondKey, advanced)
    const first = recover(sharedStore, profile, primary)
    // Each detached tab begins with the same cached revision. Only one sees the next source cut.
    const tabOne = seededStore(current)
    const tabTwo = seededStore(current)
    const secondTab = recover(tabTwo, profile, advanced)
    const firstTab = recover(tabOne, profile, primary)
    const isolation = Object.freeze({
        profiles: Object.freeze({ first: first.snapshot, second: second.snapshot, secondWasAbsent }),
        tabs: Object.freeze({ first: firstTab.snapshot, second: secondTab.snapshot, coordination: 'not-modeled' }),
    })
    return { storage, delivery, isolation, diagnostics: [conflicting, invalidOrder] }
}

/** @typedef {ReturnType<typeof createFairnessTelemetry>} Recorder */
/** @typedef {ReturnType<Recorder['snapshot']>['traces'][number]} Trace */
/** @typedef {NonNullable<Parameters<typeof buildBlackjackExplorer>[0]['annotations']>[number]['details']} ExplorerDetails */

/** @param {Fixture} fixture @param {'off'|'on'|'throwing'} mode */
function exerciseTelemetry({ source, balances }, mode) {
    /** @type {Trace[]} */
    const delivered = []
    const recorder = mode === 'off' ? null : createFairnessTelemetry(trace => {
        delivered.push(trace)
        if (mode === 'throwing') throw new Error(`${canaries.error}: ${canaries.path}`)
    })
    const handle = recorder?.openTrace()
    let recorded = 0
    for (const input of source.events) {
        if (!recorder) break
        const event = /** @type {Event} */ (input)
        if (event.source !== 'authority' || event.payload.kind !== 'committed') continue
        if (event.payload.milestone === 'accepted-start') recorded += Number(recorder.record({ kind: 'round-started' }, handle))
        if (event.payload.milestone === 'settled-result') recorded += Number(recorder.record({ kind: 'round-settled', latencyMs: 100 }, handle))
    }
    const cut = createObservatoryCut(source)
    const telemetrySnapshot = recorder?.snapshot() ?? null
    const report = Object.freeze({ authority: snapshot(cut, balances), recorded, deliveries: delivered.length,
        sinkFailures: telemetrySnapshot?.dropReasons['sink-failure'] ?? 0 })
    return { cut, report, telemetrySnapshot, delivered }
}

/** @param {Fixture} primary @param {ReturnType<typeof exerciseStore>} stores
 * @param {ReturnType<typeof exerciseTelemetry>} on @param {ReturnType<typeof exerciseTelemetry>} throwing
 */
function auditPrivacy(primary, stores, on, throwing) {
    const { source, balances } = primary
    const { cut } = on
    const annotation = /** @type {const} */ ({ source: 'authority', epoch, cutRevision: cut.cutRevision,
        eventId: 'accepted-open', roundId: 'round-open' })
    const signals = [/** @type {const} */ ({ epoch, cutRevision: cut.cutRevision, roundId: null, operationId: null,
        factId: 'storage-fault', kind: 'storage-failure', certainty: 'attempt', observedAtMs: 100 })]
    const explorer = buildBlackjackExplorer({ cut, annotations: [annotation], reconciliation: balances })
    const incidents = classifyIntegrityIncidents({ explorer, signals })
    const dashboardInput = { cut, reconciliation: balances, incidents, roundFacts: [{ roundId: 'round-open', open: true }] }
    const dashboard = buildObservatoryDashboard(dashboardInput)
    const cohort = { kind: 'synthetic-settled-fixture', key: 'reliability-fixture-v1', modelKey: 'blackjack-v1', rulesKey: 's17-v1' }
    const mathInput = { cohort, coverage: complete, rounds: [{ cohortKey: cohort.key, modelKey: cohort.modelKey, rulesKey: cohort.rulesKey,
        roundId: 'round-settled', shoeId: 'fixture-shoe', dealer: null,
        hands: [{ outcome: 'win', stakeCents: 100, grossCents: 180, actions: null }], sideBets: [] }] }
    const math = analyzeBlackjackMath(mathInput)
    const simulationSeed = 2_019_369_888
    const adapterInputs = createCrossGameFixtures()
    const tableCard = adapterInputs['table-card']
    const replayInput = { route: 'provably-fair', algorithm: { name: 'hmac-sha256', version: 'provably-fair-hmac-sha256-v1' },
        history: 'historical', commitment: 'committed-before', reveal: 'revealed', verification: 'matched' }
    const replay = describeFairnessReplay(replayInput)
    /** @type {Trace[]} */
    const privacyDeliveries = []
    const recorder = createFairnessTelemetry(trace => { privacyDeliveries.push(trace) })
    const trace = recorder.openTrace()
    const tokenAccepted = recorder.record({ kind: 'round-started', token: canaries.token }, trace)
    const rejectedReplay = describeFairnessReplay({ ...replayInput, token: canaries.token })
    const protectionInput = { session: { sessionId: 'fixture-session', start: { wallMs: 1_000, monotonicMs: 0 } },
        now: { wallMs: 1_200, monotonicMs: 200 }, settlementCoverage: /** @type {'complete-within-cut'} */ (complete),
        settlements: [{ recordId: 'settled-settled', sessionId: 'fixture-session', settledMonotonicMs: 150,
            stakeCents: 100, grossCents: 180 }] }
    const blockedDiagnostics = {
        ...unscoped('diagnostic', 'raw-diagnostic', 300), payload: { code: 'projection-failed', rawError: canaries.error },
    }
    const earlyCards = /** @type {const} */ ([{ rank: '8', suit: 'H' }, { rank: 'A', suit: 'D' }])
    const negative = {
        cutSeed: evaluate(() => createObservatoryCut({ ...source, events: [...source.events, {
            ...authority('raw-seed', 6, { kind: 'committed', milestone: 'stage' }),
            payload: { kind: 'committed', milestone: 'stage', serverSeed: canaries.seed },
        }] })),
        diagnosticError: evaluate(() => createObservatoryCut({ ...source, events: [...source.events, blockedDiagnostics] })),
        explorerHoleCard: evaluate(() => buildBlackjackExplorer({ cut, annotations: [{ ...annotation,
            details: /** @type {ExplorerDetails} */ (/** @type {unknown} */ ({ dealerHoleCard: canaries.hole })) }] })),
        explorerDrawOrder: evaluate(() => buildBlackjackExplorer({ cut, annotations: [{ ...annotation,
            details: /** @type {ExplorerDetails} */ (/** @type {unknown} */ ({ drawOrder: [canaries.draws] })) }] })),
        explorerEarlyReveal: evaluate(() => buildBlackjackExplorer({ cut, annotations: [{ ...annotation,
            details: { dealerPublicCards: earlyCards } }] })),
        incidentRawError: evaluate(() => classifyIntegrityIncidents({ explorer, signals: [{ ...signals[0],
            ...{ rawError: `${canaries.error}: ${canaries.path}` } }] })),
        dashboardPrivatePath: evaluate(() => buildObservatoryDashboard({ ...dashboardInput,
            filters: /** @type {Parameters<typeof buildObservatoryDashboard>[0]['filters']} */ (
                /** @type {unknown} */ ({ privatePath: canaries.path })) })),
        mathSeed: evaluate(() => analyzeBlackjackMath({ ...mathInput, rounds: [{ ...mathInput.rounds[0], serverSeed: canaries.seed }] })),
        adapterToken: evaluate(() => adaptCrossGame({ ...tableCard,
            records: [{ ...tableCard.records[0], token: canaries.token }, ...tableCard.records.slice(1)] })),
        protectionToken: evaluate(() => buildPersonalProtection({ ...protectionInput, settlements: [
            { ...protectionInput.settlements[0], ...{ token: canaries.token } },
        ] })),
    }
    const privateTelemetry = recorder.snapshot()
    const exceptionRejections = /** @type {Record<keyof typeof negative, boolean>} */ (
        Object.fromEntries(Object.entries(negative).map(([name, result]) => [name, result.kind === 'rejected'])))
    const rejections = Object.freeze({
        ...exceptionRejections,
        replayToken: replay.status === 'verified' && rejectedReplay.status === 'unavailable' && rejectedReplay.route === 'unknown',
        telemetryToken: tokenAccepted === false && privateTelemetry.dropReasons['invalid-event'] === 1 &&
            privateTelemetry.traces.length === 0 && privacyDeliveries.length === 0,
    })
    // No mounted exporter exists. Exercise the local serialized views and the
    // native sanitized sink callback, not an invented external transport.
    const surfaces = {
        'cut-streams': cut.streams,
        'cut-page': cut.page({ limit: 100 }),
        'cut-json': JSON.stringify(cut),
        'metric-registry': OBSERVATORY_METRIC_REGISTRY,
        'cross-game-adapters': [CROSS_GAME_CAPABILITIES, ...Object.values(adapterInputs).map(adaptCrossGame)],
        reconciliation: on.report.authority.reconciliation,
        'blackjack-explorer': explorer,
        'incident-console': incidents,
        'incident-json': JSON.stringify(incidents),
        dashboard,
        'dashboard-json': JSON.stringify(dashboard),
        'personal-protection': buildPersonalProtection(protectionInput),
        'math-lab': math,
        'math-simulation': simulateBlackjackMath({ rounds: 2, seed: simulationSeed }),
        'fairness-replay': [replay, rejectedReplay],
        'telemetry-snapshot': [on.telemetrySnapshot, throwing.telemetrySnapshot, privateTelemetry],
        'telemetry-memory-sink': [on.delivered, privacyDeliveries],
        'telemetry-throwing-sink': throwing.delivered,
        'storage-outcomes': stores.storage,
        'delivery-validation-diagnostics': stores.diagnostics,
        'privacy-validation-diagnostics': negative,
    }
    const markers = [...Object.values(canaries), String(simulationSeed)]
    let leakCount = 0
    for (const output of Object.values(surfaces)) {
        const serialized = typeof output === 'string' ? output : JSON.stringify(output)
        for (const marker of markers) if (serialized.includes(marker)) leakCount++
    }
    return Object.freeze({ externalSink: 'none', leakCount, rejections, checkedSurfaces: Object.freeze(Object.keys(surfaces)) })
}

/** Run detached deterministic correctness and privacy scenarios. No runtime clock or native store. */
export function runReliabilityBench() {
    const facts = fixture()
    const stores = exerciseStore(facts)
    const off = exerciseTelemetry(facts.primary, 'off')
    const on = exerciseTelemetry(facts.primary, 'on')
    const throwing = exerciseTelemetry(facts.primary, 'throwing')
    const parity = equal(off.cut.streams, on.cut.streams) && equal(off.cut.streams, throwing.cut.streams) &&
        equal(off.report.authority, on.report.authority) && equal(off.report.authority, throwing.report.authority)
    return Object.freeze({ storeVersion, storage: stores.storage, delivery: stores.delivery, isolation: stores.isolation,
        telemetry: Object.freeze({ off: off.report, on: on.report, throwing: throwing.report, parity }),
        privacy: auditPrivacy(facts.primary, stores, on, throwing) })
}

/** @param {number} records */
function timingFixture(records) {
    const rounds = (records - 2) / 2
    const events = new Array(records)
    for (let i = 0; i < rounds; i++) {
        const seq = 2 * i + 1
        events[seq - 1] = accepted(`accepted-${i}`, seq, `round-${i}`, 100)
        events[seq] = settled(`settled-${i}`, seq + 1, `round-${i}`, 100, 180)
    }
    events[records - 2] = accepted('accepted-open', records - 1, 'round-open', 50)
    events[records - 1] = authority('command-grant', records, { kind: 'committed', milestone: 'command-final' })
    events.reverse()
    return { store: seededStore(encodeCheckpoint({ epoch, cutRevision: records, events })),
        balances: balancesAt(records, 1000 + 80 * rounds - 50 + 25) }
}

/** @param {number[]} durations */
function percentiles(durations) {
    durations.sort((a, b) => a - b)
    return Object.freeze({ p50Ms: durations[Math.ceil(0.5 * durations.length) - 1],
        p95Ms: durations[Math.ceil(0.95 * durations.length) - 1] })
}

/** Times only the synthetic store read/decode, cut projection and reconciliation.
 * Nearest-rank milliseconds; fixture setup and percentile calculation are untimed.
 * The caller's monotonic runtime clock never enters an event, cut or ledger.
 * @param {{nowMs: () => number, warmups?: number, samples?: number}} options
 */
export function measureReliabilityBench({ nowMs, warmups = 5, samples = 20 }) {
    if (typeof nowMs !== 'function') throw new TypeError('Observatory benchmark requires a runtime timer')
    if (safeInteger(warmups) > 100 || safeInteger(samples) < 1 || samples > 100) {
        throw new RangeError('Observatory benchmark requires 0–100 warmups and 1–100 samples')
    }
    let previous = -Infinity
    function tick() {
        const now = nowMs()
        if (!Number.isFinite(now) || now < previous || (previous !== -Infinity && !Number.isFinite(now - previous))) {
            throw new RangeError('Invalid Observatory benchmark timer')
        }
        previous = now
        return now
    }
    const measurements = sizes.map(records => {
        const { store, balances } = timingFixture(records)
        /** @type {number[]} */
        const read = []
        /** @type {number[]} */
        const project = []
        /** @type {number[]} */
        const reconcile = []
        for (let i = 0; i < warmups + samples; i++) {
            const start = tick()
            const checkpoint = readCheckpoint(store, profile)
            const readEnd = tick()
            if (checkpoint.kind !== 'current') throw new Error('Expected current Observatory benchmark fixture')
            const cut = createObservatoryCut(checkpoint.input)
            const projectEnd = tick()
            const result = reconcilePracticeCredits({ cut, ...balances })
            const reconcileEnd = tick()
            if (cut.streams.authority.length !== records || result.status !== 'balanced') {
                throw new Error('Invalid Observatory timing fixture result')
            }
            if (i >= warmups) {
                read.push(readEnd - start)
                project.push(projectEnd - readEnd)
                reconcile.push(reconcileEnd - projectEnd)
            }
        }
        return Object.freeze({ records, read: percentiles(read), project: percentiles(project), reconcile: percentiles(reconcile) })
    })
    return Object.freeze({ warmups, samples, sizes: Object.freeze(measurements) })
}
