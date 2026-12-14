// @ts-check
import { authorityPayload, diagnosticPayload, exactKeys, identifier, legacyGamePayload, legacyWalletPayload, record, safeInteger } from './eventTaxonomy.js'

export const OBSERVATORY_SCHEMA_VERSION = 1

/** @typedef {'complete-within-cut'|'partial'|'capped'|'stale'|'absent'|'corrupt'|'unsupported'|'unknown'} Coverage */
/** @typedef {Readonly<{kind: 'unknown', timestampMs: null} | {kind: 'synthetic'|'legacy-wall', timestampMs: number}>} ClockProvenance */
/** @typedef {{schemaVersion: 1, eventId: string, clockProvenance: ClockProvenance, coverage: Coverage}} Metadata */
/** @typedef {Readonly<Metadata & {source: 'authority', epoch: string|null, sequence: number|null, revision: number|null, payload: ReturnType<typeof authorityPayload>}>} AuthorityEvent */
/** @typedef {{epoch: null, sequence: null, revision: null}} Unscoped */
/** @typedef {Readonly<Metadata & Unscoped & {source: 'legacy-wallet', payload: ReturnType<typeof legacyWalletPayload>}>} LegacyWalletEvent */
/** @typedef {Readonly<Metadata & Unscoped & {source: 'legacy-game', payload: ReturnType<typeof legacyGamePayload>}>} LegacyGameEvent */
/** @typedef {Readonly<Metadata & Unscoped & {source: 'diagnostic', payload: ReturnType<typeof diagnosticPayload>}>} DiagnosticEvent */
/** @typedef {AuthorityEvent|LegacyWalletEvent|LegacyGameEvent|DiagnosticEvent} ObservatoryEvent */

const coverageValues = new Set([
    'complete-within-cut', 'partial', 'capped', 'stale', 'absent', 'corrupt', 'unsupported', 'unknown',
])
const keys = ['schemaVersion', 'eventId', 'source', 'epoch', 'sequence', 'revision', 'clockProvenance', 'coverage', 'payload']
const unscoped = /** @type {const} */ ({ epoch: null, sequence: null, revision: null })

/** @param {unknown} input @returns {ClockProvenance} */
function clockProvenance(input) {
    const value = record(input)
    exactKeys(value, ['kind', 'timestampMs'])
    const { kind, timestampMs } = value
    if (kind === 'unknown' && timestampMs === null) return Object.freeze({ kind, timestampMs })
    if (kind === 'synthetic' || kind === 'legacy-wall') return Object.freeze({ kind, timestampMs: safeInteger(timestampMs) })
    throw new TypeError('Invalid Observatory clock provenance')
}

/**
 * Normalizes already sanitized fixture facts. ID fields are synthetic aliases,
 * never raw identity, request bytes, or live-store IDs. Coverage describes the
 * supplied source window and does not promote a diagnostic to domain evidence.
 * @param {unknown} input @param {string} cutEpoch @param {number} cutRevision
 * @returns {ObservatoryEvent}
 */
export function normalizeEvent(input, cutEpoch, cutRevision) {
    const value = record(input)
    exactKeys(value, keys)
    if (value.schemaVersion !== OBSERVATORY_SCHEMA_VERSION) throw new TypeError('Unsupported Observatory schema version')
    const coverage = /** @type {Coverage} */ (value.coverage)
    if (!coverageValues.has(coverage)) throw new TypeError('Invalid Observatory coverage')
    /** @type {Metadata} */
    const metadata = {
        schemaVersion: OBSERVATORY_SCHEMA_VERSION,
        eventId: identifier(value.eventId),
        clockProvenance: clockProvenance(value.clockProvenance),
        coverage,
    }
    const { source, epoch, sequence, revision, payload } = value
    if (source === 'authority') {
        const fact = authorityPayload(payload)
        const durable = fact.kind === 'committed' || fact.kind === 'rejected'
        if (epoch !== cutEpoch && (epoch !== null || durable)) throw new TypeError('Observatory authority epoch mismatch')
        if (durable) {
            const sourceRevision = safeInteger(revision)
            if (sourceRevision > cutRevision) throw new TypeError('Observatory event exceeds cut revision')
            return Object.freeze({ ...metadata, source, epoch: cutEpoch, sequence: safeInteger(sequence), revision: sourceRevision, payload: fact })
        }
        if (sequence !== null || revision !== null) throw new TypeError('Non-durable Observatory result cannot have a sequence or revision')
        return Object.freeze({ ...metadata, source, ...unscoped, epoch: epoch === null ? null : cutEpoch, payload: fact })
    }
    if (epoch !== null || sequence !== null || revision !== null) throw new TypeError('Non-authority Observatory event cannot have authority coordinates')
    if ((source === 'legacy-wallet' || source === 'legacy-game') && coverage === 'complete-within-cut') {
        throw new TypeError('Legacy Observatory coverage cannot be complete')
    }
    switch (source) {
        case 'legacy-wallet': return Object.freeze({ ...metadata, source, ...unscoped, payload: legacyWalletPayload(payload) })
        case 'legacy-game': return Object.freeze({ ...metadata, source, ...unscoped, payload: legacyGamePayload(payload) })
        case 'diagnostic': return Object.freeze({ ...metadata, source, ...unscoped, payload: diagnosticPayload(payload) })
        default: throw new TypeError('Unknown Observatory source')
    }
}
