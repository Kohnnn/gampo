// @ts-check
import { record as plainRecord } from './eventTaxonomy.js'

/** @typedef {'verified'|'deterministic_fallback'|'unavailable'} ReplayStatus */

const FALLBACK = Object.freeze({ name: 'hash-to-32', version: 'fair-rng-hash-to-32-v1' })
const LOCAL_HMAC = Object.freeze({ name: 'hmac-sha256', version: 'fair-rng-hmac-sha256-v1' })
const COMMITTED_HMAC = Object.freeze({ name: 'hmac-sha256', version: 'provably-fair-hmac-sha256-v1' })
const UNKNOWN_ALGORITHM = Object.freeze({ name: 'unknown', version: 'unknown' })
const algorithms = [FALLBACK, LOCAL_HMAC, COMMITTED_HMAC, UNKNOWN_ALGORITHM]
const replayKeys = ['route', 'algorithm', 'history', 'commitment', 'reveal', 'verification']
const algorithmKeys = ['name', 'version']
const unavailable = Object.freeze({
    basis: 'synthetic-classification',
    route: 'unknown',
    algorithm: UNKNOWN_ALGORITHM,
    history: 'unknown',
    commitment: 'unknown',
    reveal: 'unknown',
    verification: 'not-checked',
    status: 'unavailable',
})

/** @param {Record<string, unknown>} value @param {string} key @returns {unknown} */
function ownData(value, key) {
    const field = Object.getOwnPropertyDescriptor(value, key)
    return field && Object.hasOwn(field, 'value') ? field.value : undefined
}

/**
 * Apply the Observatory exact-record convention, capturing each value from its
 * descriptor rather than looking it up again on an untrusted object.
 * @param {unknown} input @param {string[]} keys @returns {Record<string, unknown>|null}
 */
function readFields(input, keys) {
    try {
        const value = plainRecord(input)
        const ownKeys = Reflect.ownKeys(value)
        if (ownKeys.length !== keys.length) return null
        const fields = Object.create(null)
        for (const key of keys) {
            if (!ownKeys.includes(key)) return null
            const field = ownData(value, key)
            if (field === undefined) return null
            fields[key] = field
        }
        return fields
    } catch {
        // Reflection can throw (e.g. revoked proxies). Never expose its context.
        return null
    }
}

/**
 * Classify already adjudicated synthetic evidence, not raw verification inputs.
 * This performs no replay, commitment check, or cryptographic verification.
 * @param {unknown} input
 */
export function describeFairnessReplay(input) {
    const fields = readFields(input, replayKeys)
    if (!fields) return unavailable
    const suppliedAlgorithm = readFields(fields.algorithm, algorithmKeys)
    if (!suppliedAlgorithm) return unavailable
    let algorithm = algorithms.find(({ name, version }) => name === suppliedAlgorithm.name && version === suppliedAlgorithm.version)
    if (!algorithm) return unavailable

    const { route, history, commitment, reveal, verification } = fields
    if (history !== 'historical' && history !== 'active' && history !== 'unknown') return unavailable
    if (commitment !== 'committed-before' && commitment !== 'missing' && commitment !== 'unknown') return unavailable
    if (reveal !== 'revealed' && reveal !== 'not-revealed' && reveal !== 'unknown') return unavailable
    if (verification !== 'matched' && verification !== 'mismatch' && verification !== 'not-checked') return unavailable

    switch (route) {
        case 'fair-rng-sync':
            // The sync HMAC is a later annotation, not the outcome algorithm.
            if (algorithm === LOCAL_HMAC) algorithm = FALLBACK
            if (algorithm !== FALLBACK && algorithm !== UNKNOWN_ALGORITHM) return unavailable
            break
        case 'fair-rng-async':
            if (algorithm !== FALLBACK && algorithm !== LOCAL_HMAC && algorithm !== UNKNOWN_ALGORITHM) return unavailable
            break
        case 'provably-fair':
            if (algorithm !== COMMITTED_HMAC && algorithm !== UNKNOWN_ALGORITHM) return unavailable
            break
        case 'unknown':
            if (algorithm !== UNKNOWN_ALGORITHM) return unavailable
            break
        default: return unavailable
    }

    /** @type {ReplayStatus} */
    let status = 'unavailable'
    if (history === 'historical' && reveal === 'revealed' && verification !== 'mismatch') {
        if (algorithm === FALLBACK) status = 'deterministic_fallback'
        if (algorithm === COMMITTED_HMAC && commitment === 'committed-before' && verification === 'matched') status = 'verified'
    }
    return Object.freeze({ basis: 'synthetic-classification', route, algorithm, history, commitment, reveal, verification, status })
}

const WINDOW_CAPACITY = 64
const HANDLE_CAPACITY = 32
const ALIAS_CAPACITY = WINDOW_CAPACITY + HANDLE_CAPACITY
const SINK_CAPACITY = 8
const MAX_LATENCY_MS = 60_000
const explicitBoundsMs = Object.freeze([5, 10, 25, 50, 100, 250, 1000, 5000])

/** @typedef {'round-started'|'round-blocked'|'round-settled'|'settlement-failed'|'storage-error'|'duplicate-attempt'|'invariant-violation'} EventKind */
/** @typedef {Readonly<{kind: EventKind, traceAlias: number|null, latencyBucket: number|null}>} TraceRow */
/** @typedef {'invalid-event'|'invalid-trace'|'sink-failure'|'sink-busy'} DropReason */
/** @typedef {{trace: TraceRow|null, dropReason: DropReason|null}} WindowSlot */

/** @param {unknown} input @returns {{kind: EventKind, latencyBucket: number|null}|null} */
function readEvent(input) {
    try {
        const value = plainRecord(input)
        const ownKeys = Reflect.ownKeys(value)
        if ((ownKeys.length !== 1 && ownKeys.length !== 2) || !ownKeys.includes('kind')) return null
        const kind = ownData(value, 'kind')
        switch (kind) {
            case 'round-started':
            case 'round-blocked':
            case 'settlement-failed':
            case 'storage-error':
            case 'duplicate-attempt':
            case 'invariant-violation':
                return ownKeys.length === 1 ? { kind, latencyBucket: null } : null
            case 'round-settled': {
                if (ownKeys.length !== 2 || !ownKeys.includes('latencyMs')) return null
                const latency = ownData(value, 'latencyMs')
                if (typeof latency !== 'number' || !Number.isInteger(latency) || latency < 0 || latency > MAX_LATENCY_MS) return null
                const bucket = explicitBoundsMs.findIndex(bound => latency <= bound)
                return { kind, latencyBucket: bucket < 0 ? explicitBoundsMs.length : bucket }
            }
            default: return null
        }
    } catch {
        return null
    }
}

/**
 * In-memory recorder for detached synthetic fixtures only. It does not accept a
 * result, mutate financial state, read an environment, or start an exporter.
 * The optional sink receives only a sanitized frozen trace row. Its return
 * value never governs whether a local observation was accepted.
 * @param {(trace: TraceRow) => unknown} [sink]
 */
export function createFairnessTelemetry(sink) {
    const observe = typeof sink === 'function' ? sink : null
    /** @type {WindowSlot[]} */
    const slots = new Array(WINDOW_CAPACITY)
    /** @type {Map<unknown, number>} */
    const handles = new Map()
    // A retained handle and every row in the window reserve their alias. The
    // number space stays bounded without collisions between retained traces.
    const aliasRefs = new Uint8Array(ALIAS_CAPACITY + 1)
    let nextAlias = 1
    let nextSlot = 0
    let size = 0
    let pendingSinkCalls = 0

    function openTrace() {
        if (handles.size === HANDLE_CAPACITY) {
            for (const [oldest, alias] of handles) {
                handles.delete(oldest)
                aliasRefs[alias]--
                break
            }
        }
        while (aliasRefs[nextAlias] !== 0) nextAlias = nextAlias % ALIAS_CAPACITY + 1
        const handle = Object.freeze(Object.create(null))
        handles.set(handle, nextAlias)
        aliasRefs[nextAlias]++
        nextAlias = nextAlias % ALIAS_CAPACITY + 1
        return /** @type {object} */ (handle)
    }

    /** @param {TraceRow|null} trace @param {DropReason|null} dropReason */
    function append(trace, dropReason) {
        const evictedAlias = slots[nextSlot]?.trace?.traceAlias
        if (evictedAlias != null) aliasRefs[evictedAlias]--
        const slot = { trace, dropReason }
        slots[nextSlot] = slot
        nextSlot = (nextSlot + 1) % WINDOW_CAPACITY
        if (size < WINDOW_CAPACITY) size++
        if (trace?.traceAlias != null) aliasRefs[trace.traceAlias]++
        return slot
    }

    /** @param {Promise<unknown>} delivery @param {WindowSlot} slot */
    async function finishDelivery(delivery, slot) {
        try {
            await delivery
        } catch {
            // An evicted slot is no longer visible and is never reinserted.
            slot.dropReason = 'sink-failure'
        } finally {
            pendingSinkCalls--
        }
    }

    /** @param {unknown} event @param {unknown} [handle] */
    function record(event, handle) {
        const fields = readEvent(event)
        if (!fields) {
            append(null, 'invalid-event')
            return false
        }
        const alias = handle === undefined ? null : handles.get(handle)
        if (alias === undefined) {
            append(null, 'invalid-trace')
            return false
        }
        const trace = Object.freeze({ kind: fields.kind, traceAlias: alias, latencyBucket: fields.latencyBucket })
        const slot = append(trace, null)
        if (!observe) return true
        if (pendingSinkCalls === SINK_CAPACITY) {
            slot.dropReason = 'sink-busy'
            return true
        }
        // Reserve before calling even a synchronous sink (which may reenter).
        pendingSinkCalls++
        try {
            const delivery = observe(trace)
            if (delivery !== null && (typeof delivery === 'object' || typeof delivery === 'function')) {
                const then = /** @type {{then?: unknown}} */ (delivery).then
                if (typeof then === 'function') {
                    const completion = new Promise((resolve, reject) => Reflect.apply(then, delivery, [resolve, reject]))
                    void finishDelivery(completion, slot)
                    return true
                }
            }
        } catch {
            slot.dropReason = 'sink-failure'
        }
        pendingSinkCalls--
        return true
    }

    function snapshot() {
        const counters = {
            'round-started': 0,
            'round-blocked': 0,
            'round-settled': 0,
            'settlement-failed': 0,
            'storage-error': 0,
            'duplicate-attempt': 0,
            'invariant-violation': 0,
            'diagnostic-drop': 0,
        }
        const dropReasons = { 'invalid-event': 0, 'invalid-trace': 0, 'sink-failure': 0, 'sink-busy': 0 }
        const bucketCounts = Array.from({ length: explicitBoundsMs.length + 1 }, () => 0)
        /** @type {TraceRow[]} */
        const traces = []
        for (let i = 0; i < size; i++) {
            const { trace, dropReason } = slots[(nextSlot + WINDOW_CAPACITY - size + i) % WINDOW_CAPACITY]
            if (dropReason !== null) {
                dropReasons[dropReason]++
                counters['diagnostic-drop']++
            }
            if (trace) {
                counters[trace.kind]++
                if (trace.latencyBucket !== null) bucketCounts[trace.latencyBucket]++
                traces.push(trace)
            }
        }
        return Object.freeze({
            schemaVersion: 1,
            basis: 'synthetic-local',
            window: Object.freeze({ capacity: WINDOW_CAPACITY, size }),
            counters: Object.freeze(counters),
            dropReasons: Object.freeze(dropReasons),
            gauges: Object.freeze({ retainedTraceHandles: handles.size, pendingSinkCalls }),
            histograms: Object.freeze({
                settlementLatencyMs: Object.freeze({ explicitBoundsMs, bucketCounts: Object.freeze(bucketCounts) }),
            }),
            traces: Object.freeze(traces),
        })
    }

    return Object.freeze({ openTrace, record, snapshot })
}
