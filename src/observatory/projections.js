// @ts-check
import { identifier, safeInteger } from './eventTaxonomy.js'
import { normalizeEvent, OBSERVATORY_SCHEMA_VERSION } from './schema.js'

/** @typedef {import('./schema.js').ObservatoryEvent} ObservatoryEvent */
/** @typedef {import('./schema.js').AuthorityEvent} AuthorityEvent */
/** @typedef {{roundId: string, accepted: AuthorityEvent|null, settled: AuthorityEvent|null}} Round */
/** @typedef {Readonly<Record<never, never>>} Cursor */

const sourceOrder = { authority: 0, 'legacy-wallet': 1, 'legacy-game': 2, diagnostic: 3 }
/** @param {string} a @param {string} b */
const compareId = (a, b) => a < b ? -1 : a > b ? 1 : 0

/** @param {ObservatoryEvent} a @param {ObservatoryEvent} b */
function compareEvents(a, b) {
    const source = sourceOrder[a.source] - sourceOrder[b.source]
    if (source) return source
    if (a.sequence !== b.sequence) {
        if (a.sequence === null) return 1
        if (b.sequence === null) return -1
        return a.sequence - b.sequence
    }
    return compareId(a.eventId, b.eventId)
}

/**
 * Creates an unmounted, immutable snapshot. No clocks or sources are queried.
 * Equal deliveries coalesce by (source, eventId); conflicting IDs or duplicate
 * round milestones fail the cut. A missing milestone is unobserved, not false.
 * Paging is ordered by source then durable sequence/eventId, with unknown
 * sequences last in their stream. A cursor only resumes on this cut object.
 * @param {{epoch: string, cutRevision: number, events: readonly unknown[]}} input
 */
export function createObservatoryCut({ epoch, cutRevision, events }) {
    const cutEpoch = identifier(epoch)
    const revision = safeInteger(cutRevision)
    if (!Array.isArray(events)) throw new TypeError('Expected Observatory events array')
    /** @type {Map<string, ObservatoryEvent>} */
    const byId = new Map()
    for (const input of events) {
        const event = normalizeEvent(input, cutEpoch, revision)
        const key = event.source + ':' + event.eventId
        const previous = byId.get(key)
        if (!previous) byId.set(key, event)
        // Normalization constructs own-data records in a fixed key order.
        else if (JSON.stringify(previous) !== JSON.stringify(event)) throw new TypeError('Conflicting Observatory event identity')
    }
    const rows = [...byId.values()].sort(compareEvents)
    /** @type {AuthorityEvent[]} */
    const authority = []
    /** @type {import('./schema.js').LegacyWalletEvent[]} */
    const legacyWallet = []
    /** @type {import('./schema.js').LegacyGameEvent[]} */
    const legacyGame = []
    /** @type {import('./schema.js').DiagnosticEvent[]} */
    const diagnostics = []
    /** @type {Map<string, Round>} */
    const byRound = new Map()
    for (const event of rows) {
        switch (event.source) {
            case 'legacy-wallet': legacyWallet.push(event); continue
            case 'legacy-game': legacyGame.push(event); continue
            case 'diagnostic': diagnostics.push(event); continue
            case 'authority': authority.push(event)
        }
        const fact = event.payload
        if (fact.kind !== 'committed' || (fact.milestone !== 'accepted-start' && fact.milestone !== 'settled-result')) continue
        const round = byRound.get(fact.roundId) ?? { roundId: fact.roundId, accepted: null, settled: null }
        const slot = fact.milestone === 'accepted-start' ? 'accepted' : 'settled'
        if (round[slot] !== null) throw new TypeError('Duplicate Observatory round milestone')
        round[slot] = event
        byRound.set(round.roundId, round)
    }
    const rounds = Object.freeze([...byRound.values()].map(round => {
        const accepted = round.accepted?.sequence
        const settled = round.settled?.sequence
        if (accepted != null && settled != null && accepted > settled) throw new TypeError('Out-of-order Observatory round milestones')
        return Object.freeze(round)
    }))
    const streams = Object.freeze({
        authority: Object.freeze(authority),
        legacyWallet: Object.freeze(legacyWallet),
        legacyGame: Object.freeze(legacyGame),
        diagnostics: Object.freeze(diagnostics),
    })
    /** @type {WeakMap<Cursor, number>} */
    const offsets = new WeakMap()

    /** @param {{limit?: number, cursor?: Cursor|null}} [options] */
    function page({ limit = 50, cursor = null } = {}) {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Observatory page limit must be 1–100')
        const start = cursor === null ? 0 : offsets.get(cursor)
        if (start === undefined) throw new TypeError('Invalid or foreign Observatory cursor')
        const end = Math.min(start + limit, rows.length)
        const nextCursor = end < rows.length ? Object.freeze({}) : null
        if (nextCursor !== null) offsets.set(nextCursor, end)
        return Object.freeze({ rows: Object.freeze(rows.slice(start, end)), nextCursor, cutRevision: revision })
    }
    return Object.freeze({ schemaVersion: OBSERVATORY_SCHEMA_VERSION, epoch: cutEpoch, cutRevision: revision, streams, rounds, page })
}
