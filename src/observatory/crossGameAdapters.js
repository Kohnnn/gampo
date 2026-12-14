// @ts-check
import { record, safeInteger } from './eventTaxonomy.js'

/** @typedef {keyof typeof CROSS_GAME_CAPABILITIES} Family */
/** @typedef {typeof CROSS_GAME_CAPABILITIES[Family]['modes'][number]} Mode */
/** @typedef {keyof typeof detailRules} Grain */
/** @typedef {typeof detailRules[Grain][number][number]} DetailState */
/** @typedef {typeof outcomes[number]} Outcome */
/** @typedef {{eventId: number, sequence: number, parentId: number}} Coordinates */
/** @typedef {{kind: 'accepted', mode: Mode, stakeCents: number} |
 * {kind: 'rejected', mode: Mode} |
 * {kind: 'top-up', stakeCents: number} |
 * {kind: 'detail', grain: Grain, detailId: number, state: DetailState} |
 * {kind: 'terminal', outcome: Outcome, grossCents: number}} FactBody */
/** @typedef {Coordinates & FactBody} Fact */
/** @typedef {{source: 'synthetic', family: Family, records: readonly Fact[]}} Batch */
/** @typedef {{parentId: number, mode: Mode, status: 'accepted'|'rejected'|'partial'|'terminal',
 * stakeCents: number|null, grossCents: number|null, outcome: Outcome|null}} Parent */
/** @typedef {{parentId: number, grain: Grain, detailId: number, state: DetailState}} Detail */

/**
 * @template {string} M
 * @template {Grain} G
 * @param {{modes: readonly M[], parentGrain: string, detailGrains: readonly G[], authoritySupport: string,
 * correlation: string, fairnessReplay: string, unavailable: string}} fields
 */
function capability({ modes, detailGrains, ...facts }) {
    return Object.freeze({ ...facts, modes: Object.freeze(modes), detailGrains: Object.freeze(detailGrains) })
}

/** Source capabilities at 16cbadbb, not claims about mounted OBS-11 coverage. */
export const CROSS_GAME_CAPABILITIES = Object.freeze({
    'table-card': capability({
        modes: /** @type {const} */ (['round']),
        parentGrain: 'One submitted table wager or playing round; aggregate stakes and terminal gross.',
        detailGrains: ['hand', 'side-bet'],
        authoritySupport: 'Mounted legacy wallet and separate history; standalone authority is not mounted.',
        correlation: 'No durable wallet → round → hand/side bet join; synthetic parent IDs only.',
        fairnessReplay: 'Route-specific rolls or shoe observations do not establish full round replay.',
        unavailable: 'Durable split/insurance/side-bet recovery, hidden cards and per-chip wallet attribution.',
    }),
    originals: capability({
        modes: /** @type {const} */ (['round', 'plinko-ball']),
        parentGrain: 'One paid turn, or one paid Plinko ball (not the enclosing submission).',
        detailGrains: ['step', 'ball'],
        authoritySupport: 'Mounted legacy writes; a game summary or Auto acknowledgement is not authority.',
        correlation: 'A Plinko engine ball ID links in-flight callbacks; no durable wallet → ball join.',
        fairnessReplay: 'Local RNG history does not reproduce accepted progression or physical landing.',
        unavailable: 'Open board/ball recovery, missing settlements, full replay and request-batch wallet totals.',
    }),
    slots: capability({
        modes: /** @type {const} */ (['paid-spin', 'bonus-buy']),
        parentGrain: 'One paid spin or bonus purchase; at most one aggregate terminal gross in this synthetic cut.',
        detailGrains: ['bonus-chain', 'free-spin'],
        authoritySupport: 'Mounted legacy wallet credits each positive spin return; no standalone chain authority.',
        correlation: 'Retained freeSpin/bonusBuy flags identify result type, not a durable paid-parent chain.',
        fairnessReplay: 'Configuration, saved spin summaries and roll history are not sufficient for replay.',
        unavailable: 'Live paid-parent aggregation, restart/retrigger recovery, hidden grid/draws and configured-feature backfill.',
    }),
    'cases-inventory': capability({
        modes: /** @type {const} */ (['batch']),
        parentGrain: 'One paid batch of case openings; drops are not wagers or returns.',
        detailGrains: ['item'],
        authoritySupport: 'Legacy wallet, game summary and capped collection records; no atomic batch authority.',
        correlation: 'Summary has picks, but no durable wallet → batch → inventory-drop join.',
        fairnessReplay: 'Manifest, pick labels and bounded roll history do not restore an accepted batch.',
        unavailable: 'Missing drops/reveal recovery, item valuation as wallet return, hidden draws and collection backfill.',
    }),
    poker: capability({
        modes: /** @type {const} */ (['cash', 'tournament']),
        parentGrain: 'One cash or tournament session for practice credits; hands use table chips.',
        detailGrains: ['hand'],
        authoritySupport: 'Legacy buy-in/top-up/rebuy/cash-out/prize; optional hand-history sink.',
        correlation: 'No durable wallet → session → hand join; hand betAmount is not credit turnover.',
        fairnessReplay: 'Retained showdowns do not identify all decisions, exact deck or hidden cards.',
        unavailable: 'Reconstructing sessions from hands, tournament bankroll accounting from stacks, full replay.',
    }),
    sportsbook: capability({
        modes: /** @type {const} */ (['single', 'multi', 'system-2']),
        parentGrain: 'One synthetic ticket; legs and combinations are nonmonetary detail.',
        detailGrains: ['leg', 'combination'],
        authoritySupport: 'Mounted checked local v2 ticket/wallet/history persistence is not standalone authority or atomic storage.',
        correlation: 'Some retained v2 tickets have exact debit/settlement IDs; no join inferred and OBS-11 reads no tickets.',
        fairnessReplay: 'Synthetic dispositions only; no quote, result, pricing or settlement replay.',
        unavailable: 'Bookmaker/provider feed, odds, eligibility, valuation, combinatorics and missing ticket/wallet backfill.',
    }),
})

// A synthetic detail can arrive already resolved; its predecessors are not backfilled.
// Tuple: allowed first observation; allowed transition from an open observation.
const detailRules = /** @type {const} */ ({
    hand: [['dealt', 'resolved'], ['resolved']],
    'side-bet': [['pending', 'resolved'], ['resolved']],
    step: [['advanced', 'completed'], ['advanced', 'completed']],
    ball: [['in-flight', 'landed'], ['landed']],
    'bonus-chain': [['started'], ['retriggered', 'completed']],
    'free-spin': [['started', 'resolved'], ['resolved']],
    item: [['pending', 'revealed'], ['revealed']],
    leg: [['pending', 'won', 'lost', 'void'], ['won', 'lost', 'void']],
    combination: [['pending', 'settled', 'lost', 'void'], ['settled', 'lost', 'void']],
})
const openDetails = new Set(['dealt', 'pending', 'advanced', 'in-flight', 'started', 'retriggered'])
const outcomes = /** @type {const} */ (['win', 'loss', 'push', 'cashout', 'prize', 'abandon', 'bust', 'void', 'partial'])
const coordinates = ['eventId', 'sequence', 'parentId', 'kind']
const factKeys = {
    accepted: [...coordinates, 'mode', 'stakeCents'],
    rejected: [...coordinates, 'mode'],
    'top-up': [...coordinates, 'stakeCents'],
    detail: [...coordinates, 'grain', 'detailId', 'state'],
    terminal: [...coordinates, 'outcome', 'grossCents'],
}
const MAX_RECORDS = 1024
const MAX_ALIAS = 1_000_000

function invalidInput() {
    return new TypeError('Invalid synthetic cross-game input')
}

function invalidTransition() {
    return new TypeError('Invalid synthetic cross-game transition')
}

/** @param {object} input @param {string|number} key @returns {unknown} */
function data(input, key) {
    const field = Object.getOwnPropertyDescriptor(input, key)
    if (!field || !Object.hasOwn(field, 'value')) throw invalidInput()
    return field.value
}

/** @param {Record<string, unknown>} row @param {string[]} keys */
function fields(row, keys) {
    const ownKeys = Reflect.ownKeys(row)
    if (ownKeys.length !== keys.length || ownKeys.some(key => typeof key !== 'string' || !keys.includes(key))) {
        throw invalidInput()
    }
    /** @type {Record<string, unknown>} */
    const values = Object.create(null)
    for (const key of keys) values[key] = data(row, key)
    return values
}

/** @template T @param {unknown} value @param {readonly T[]} allowed @returns {T} */
function member(value, allowed) {
    const candidate = /** @type {T} */ (value)
    if (!allowed.includes(candidate)) throw invalidInput()
    return candidate
}

/** @param {unknown} value */
function positive(value) {
    const number = safeInteger(value)
    if (!number) throw invalidInput()
    return number
}

/** @param {unknown} value */
function alias(value) {
    const id = positive(value)
    if (id > MAX_ALIAS) throw invalidInput()
    return id
}

/** @param {unknown} input @param {Family} family @returns {Fact} */
function decodeFact(input, family) {
    const row = record(input)
    const kind = data(row, 'kind')
    if (typeof kind !== 'string' || !Object.hasOwn(factKeys, kind)) throw invalidInput()
    const tag = /** @type {keyof typeof factKeys} */ (kind)
    const value = fields(row, factKeys[tag])
    const base = { eventId: alias(value.eventId), sequence: alias(value.sequence), parentId: alias(value.parentId) }
    /** @type {{modes: readonly Mode[], detailGrains: readonly Grain[]}} */
    const { modes, detailGrains } = CROSS_GAME_CAPABILITIES[family]
    switch (tag) {
        case 'accepted': return { ...base, kind: tag, mode: member(value.mode, modes), stakeCents: positive(value.stakeCents) }
        case 'rejected': return { ...base, kind: tag, mode: member(value.mode, modes) }
        case 'top-up': return { ...base, kind: tag, stakeCents: positive(value.stakeCents) }
        case 'terminal': return { ...base, kind: tag, outcome: member(value.outcome, outcomes), grossCents: safeInteger(value.grossCents) }
        case 'detail': {
            const grain = member(value.grain, detailGrains)
            const [initial, next] = detailRules[grain]
            const state = /** @type {DetailState} */ (value.state)
            if (!(/** @type {readonly DetailState[]} */ (initial)).includes(state)
                && !(/** @type {readonly DetailState[]} */ (next)).includes(state)) throw invalidInput()
            return { ...base, kind: tag, grain, detailId: alias(value.detailId), state }
        }
    }
}

/** @param {unknown} input @returns {Batch} */
function decodeBatch(input) {
    try {
        const { source, family, records } = fields(record(input), ['source', 'family', 'records'])
        if (source !== 'synthetic' || typeof family !== 'string' || !Object.hasOwn(CROSS_GAME_CAPABILITIES, family)
            || !Array.isArray(records) || Object.getPrototypeOf(records) !== Array.prototype) throw invalidInput()
        const key = /** @type {Family} */ (family)
        const length = safeInteger(data(records, 'length'))
        if (length > MAX_RECORDS) throw invalidInput()
        const ownKeys = Reflect.ownKeys(records)
        if (ownKeys.length !== length + 1 || ownKeys[length] !== 'length') throw invalidInput()
        /** @type {Fact[]} */
        const decoded = []
        for (let index = 0; index < length; index += 1) {
            if (ownKeys[index] !== String(index)) throw invalidInput()
            decoded.push(decodeFact(data(records, index), key))
        }
        return { source, family: key, records: decoded }
    } catch {
        // Reflection can throw arbitrary values from a Proxy. Expose only the constant error.
        throw invalidInput()
    }
}

/** @param {Fact} a @param {Fact} b */
function sameFact(a, b) {
    if (a.sequence !== b.sequence || a.parentId !== b.parentId) return false
    switch (a.kind) {
        case 'accepted': return b.kind === a.kind && a.mode === b.mode && a.stakeCents === b.stakeCents
        case 'rejected': return b.kind === a.kind && a.mode === b.mode
        case 'top-up': return b.kind === a.kind && a.stakeCents === b.stakeCents
        case 'detail': return b.kind === a.kind && a.grain === b.grain && a.detailId === b.detailId && a.state === b.state
        case 'terminal': return b.kind === a.kind && a.outcome === b.outcome && a.grossCents === b.grossCents
    }
}

/** @param {readonly Fact[]} records */
function uniqueFacts(records) {
    /** @type {Map<number, Fact>} */
    const events = new Map()
    for (const fact of records) {
        const seen = events.get(fact.eventId)
        if (!seen) events.set(fact.eventId, fact)
        else if (!sameFact(fact, seen)) throw invalidTransition()
    }
    return [...events.values()].sort((a, b) => a.sequence - b.sequence)
}

/** @typedef {{row: Parent, details: Map<Grain, Map<number, Detail>>}} ParentEntry */

/** @param {ParentEntry} parent @param {Extract<Fact, {kind: 'detail'}>} fact */
function addDetail({ row, details }, { grain, detailId, state }) {
    if (row.mode === 'plinko-ball' ? grain !== 'ball' : grain === 'ball') throw invalidTransition()
    if (grain === 'free-spin' && !hasState(details.get('bonus-chain'), openDetails)) throw invalidTransition()
    if (grain === 'bonus-chain' && state === 'completed' && hasState(details.get('free-spin'), openDetails)) {
        throw invalidTransition()
    }
    let byId = details.get(grain)
    if (!byId) {
        byId = new Map()
        details.set(grain, byId)
    }
    const previous = byId.get(detailId)
    if (!previous && byId.size && (grain === 'ball' || grain === 'bonus-chain'
        || (grain === 'leg' && row.mode === 'single')
        || (grain === 'combination' && row.mode !== 'system-2'))) throw invalidTransition()
    const [initial, next] = detailRules[grain]
    const allowed = previous ? (openDetails.has(previous.state) ? next : []) : initial
    if (!(/** @type {readonly DetailState[]} */ (allowed)).includes(state)) throw invalidTransition()
    byId.set(detailId, { parentId: row.parentId, grain, detailId, state })
    row.status = 'partial'
}

/** @param {Map<number, Detail>|undefined} details @param {ReadonlySet<string>} states */
function hasState(details, states) {
    if (details) for (const detail of details.values()) if (states.has(detail.state)) return true
    return false
}

const lost = new Set(['lost'])
const graded = new Set(['won', 'lost', 'settled'])
const walkAway = new Set(['abandon', 'bust', 'cashout'])

/** @param {Mode} mode @param {Outcome} outcome @param {number} stake @param {number} gross */
function validGross(mode, outcome, stake, gross) {
    if (mode === 'cash') return outcome === 'cashout' || ((outcome === 'bust' || outcome === 'abandon') && gross === 0)
    if (mode === 'tournament') return outcome === 'prize' ? gross > 0 : (outcome === 'loss' || outcome === 'abandon') && gross === 0
    const ticket = mode === 'single' || mode === 'multi' || mode === 'system-2'
    switch (outcome) {
        case 'win': return gross > stake
        case 'loss': return ticket ? gross === 0 : gross < stake
        case 'push': return gross === stake
        case 'cashout': return (ticket || mode === 'round') && gross > 0
        case 'bust': return mode === 'round' && gross === 0
        case 'void': return ticket && gross === stake
        case 'partial': return ticket && gross > 0 && gross < stake
        default: return false
    }
}

/** @param {Family} family @param {ParentEntry} parent @param {Extract<Fact, {kind: 'terminal'}>} fact */
function finishParent(family, { row, details }, { outcome, grossCents }) {
    if (row.stakeCents === null || !validGross(row.mode, outcome, row.stakeCents, grossCents)
        || (family === 'table-card' && (outcome === 'cashout' || outcome === 'bust'))) throw invalidTransition()
    if (family === 'sportsbook') {
        const legs = details.get('leg')
        const combinations = details.get('combination')
        const lostCombination = hasState(combinations, lost)
        if (outcome === 'cashout' || (row.mode !== 'system-2' && outcome !== 'loss')) {
            if (hasState(legs, lost) || lostCombination) throw invalidTransition()
        }
        if (outcome !== 'cashout' && (hasState(combinations, openDetails)
            || (hasState(legs, openDetails) && !(outcome === 'loss' && lostCombination))
            || (outcome === 'void' && (hasState(legs, graded) || hasState(combinations, graded))))) {
            throw invalidTransition()
        }
    } else if (!(walkAway.has(outcome) && (family === 'poker' || family === 'originals'))) {
        for (const group of details.values()) if (hasState(group, openDetails)) throw invalidTransition()
    }
    row.status = 'terminal'
    row.outcome = outcome
    row.grossCents = grossCents
}

/** @param {number} total @param {number} amount */
function sumCents(total, amount) {
    const sum = total + amount
    if (!Number.isSafeInteger(sum)) throw new RangeError('Unsafe synthetic cross-game total')
    return sum
}

/**
 * Read one bounded, synthetic-only batch. Records may arrive out of order; their
 * sequence aliases supply order inside this cut, not timestamps or authority IDs.
 * Equal event deliveries coalesce. Conflicts invalidate the entire projection.
 * Only canonical monetary/control records affect supplied GC-cent totals. This
 * does not infer missing terminal rows, reconcile a wallet or write any storage.
 * @param {unknown} input
 */
export function adaptCrossGame(input) {
    const { source, family, records } = decodeBatch(input)
    const facts = uniqueFacts(records)
    /** @type {Map<number, ParentEntry>} */
    const parents = new Map()
    let sequence = 0
    for (const fact of facts) {
        if (fact.sequence === sequence) throw invalidTransition()
        sequence = fact.sequence
        const parent = parents.get(fact.parentId)
        if (fact.kind === 'accepted' || fact.kind === 'rejected') {
            if (parent) throw invalidTransition()
            parents.set(fact.parentId, {
                row: { parentId: fact.parentId, mode: fact.mode, status: fact.kind,
                    stakeCents: fact.kind === 'accepted' ? fact.stakeCents : null, grossCents: null, outcome: null },
                details: new Map(),
            })
        } else {
            if (!parent || parent.row.status === 'rejected' || parent.row.status === 'terminal') throw invalidTransition()
            if (fact.kind === 'detail') addDetail(parent, fact)
            else if (fact.kind === 'terminal') finishParent(family, parent, fact)
            else {
                if (parent.row.mode !== 'cash' || parent.row.stakeCents === null) throw invalidTransition()
                parent.row.stakeCents = sumCents(parent.row.stakeCents, fact.stakeCents)
                parent.row.status = 'partial'
            }
        }
    }

    const totals = { acceptedDebitCents: 0, committedGrossCents: 0, openStakeCents: 0 }
    /** @type {Readonly<Parent>[]} */
    const rows = []
    /** @type {Readonly<Detail>[]} */
    const details = []
    for (const { row, details: groups } of [...parents.values()].sort((a, b) => a.row.parentId - b.row.parentId)) {
        rows.push(Object.freeze(row))
        if (row.stakeCents !== null) {
            totals.acceptedDebitCents = sumCents(totals.acceptedDebitCents, row.stakeCents)
            if (row.grossCents === null) totals.openStakeCents = sumCents(totals.openStakeCents, row.stakeCents)
            else totals.committedGrossCents = sumCents(totals.committedGrossCents, row.grossCents)
        }
        for (const grain of [...groups.keys()].sort()) {
            const group = groups.get(grain)
            if (group) for (const detail of [...group.values()].sort((a, b) => a.detailId - b.detailId)) details.push(Object.freeze(detail))
        }
    }
    return Object.freeze({ source, family, parents: Object.freeze(rows), details: Object.freeze(details),
        totals: Object.freeze(totals), replayCount: records.length - facts.length })
}

/** @typedef {{parentId: number} & FactBody} FixtureFact */

/** @param {number} parentId @param {Mode} mode @param {number} stakeCents @returns {FixtureFact} */
const accepted = (parentId, mode, stakeCents) => ({ parentId, kind: 'accepted', mode, stakeCents })
/** @param {number} parentId @param {Mode} mode @returns {FixtureFact} */
const rejected = (parentId, mode) => ({ parentId, kind: 'rejected', mode })
/** @param {number} parentId @param {Grain} grain @param {number} detailId @param {DetailState} state @returns {FixtureFact} */
const detail = (parentId, grain, detailId, state) => ({ parentId, kind: 'detail', grain, detailId, state })
/** @param {number} parentId @param {Outcome} outcome @param {number} grossCents @returns {FixtureFact} */
const terminal = (parentId, outcome, grossCents) => ({ parentId, kind: 'terminal', outcome, grossCents })

/** @template {Family} F @param {F} family @param {FixtureFact[]} facts @param {number} [replayIndex] */
function fixture(family, facts, replayIndex) {
    const records = facts.map((fact, index) => ({ ...fact, eventId: index + 1, sequence: index + 1 }))
    if (replayIndex !== undefined) records.push({ ...records[replayIndex] })
    return { source: /** @type {const} */ ('synthetic'), family, records }
}

/** Fresh local fixture batches. The independently stated expectations live in the OBS-11 matrix. */
export function createCrossGameFixtures() {
    return {
        'table-card': fixture('table-card', [
            accepted(1, 'round', 1000),
            detail(1, 'hand', 1, 'dealt'), detail(1, 'hand', 1, 'resolved'), detail(1, 'hand', 2, 'resolved'),
            detail(1, 'side-bet', 1, 'pending'), detail(1, 'side-bet', 1, 'resolved'), terminal(1, 'win', 1100),
            rejected(2, 'round'), accepted(3, 'round', 400), detail(3, 'hand', 1, 'dealt'), accepted(4, 'round', 500),
        ]),
        originals: fixture('originals', [
            accepted(1, 'plinko-ball', 700), detail(1, 'ball', 1, 'in-flight'), detail(1, 'ball', 1, 'landed'),
            terminal(1, 'loss', 400), rejected(2, 'round'), accepted(3, 'round', 100), detail(3, 'step', 1, 'advanced'),
            accepted(4, 'plinko-ball', 200),
        ]),
        slots: fixture('slots', [
            accepted(1, 'bonus-buy', 2000), detail(1, 'bonus-chain', 1, 'started'),
            detail(1, 'free-spin', 1, 'started'), detail(1, 'free-spin', 1, 'resolved'),
            detail(1, 'bonus-chain', 1, 'retriggered'), detail(1, 'free-spin', 2, 'resolved'),
            detail(1, 'bonus-chain', 1, 'completed'), terminal(1, 'win', 3900),
            rejected(2, 'bonus-buy'), accepted(3, 'paid-spin', 400), detail(3, 'bonus-chain', 1, 'started'),
            detail(3, 'free-spin', 1, 'started'), accepted(4, 'paid-spin', 200),
            accepted(5, 'paid-spin', 500), terminal(5, 'loss', 0),
        ], 7),
        'cases-inventory': fixture('cases-inventory', [
            accepted(1, 'batch', 1500), detail(1, 'item', 1, 'pending'), detail(1, 'item', 1, 'revealed'),
            detail(1, 'item', 2, 'revealed'), terminal(1, 'loss', 1400),
            rejected(2, 'batch'), accepted(3, 'batch', 200), detail(3, 'item', 1, 'pending'), accepted(4, 'batch', 300),
        ]),
        poker: fixture('poker', [
            accepted(1, 'cash', 4500), detail(1, 'hand', 1, 'dealt'), detail(1, 'hand', 1, 'resolved'),
            { parentId: 1, kind: 'top-up', stakeCents: 500 }, terminal(1, 'cashout', 2000),
            rejected(2, 'tournament'), accepted(3, 'cash', 1500), detail(3, 'hand', 1, 'dealt'), accepted(4, 'cash', 1000),
            accepted(5, 'tournament', 500), detail(5, 'hand', 1, 'resolved'), terminal(5, 'prize', 1250),
        ]),
        sportsbook: fixture('sportsbook', [
            accepted(1, 'system-2', 1700), detail(1, 'leg', 1, 'pending'), detail(1, 'leg', 1, 'won'),
            detail(1, 'leg', 2, 'void'), detail(1, 'leg', 3, 'won'), detail(1, 'combination', 1, 'pending'),
            detail(1, 'combination', 1, 'settled'), detail(1, 'combination', 2, 'settled'),
            detail(1, 'combination', 3, 'settled'), terminal(1, 'win', 1900),
            rejected(2, 'system-2'), accepted(3, 'multi', 400), detail(3, 'leg', 1, 'pending'),
            detail(3, 'combination', 1, 'pending'), accepted(4, 'single', 300),
            accepted(5, 'single', 1000), detail(5, 'leg', 1, 'pending'), terminal(5, 'cashout', 200),
            accepted(6, 'multi', 300), detail(6, 'leg', 1, 'void'), detail(6, 'leg', 2, 'void'),
            detail(6, 'combination', 1, 'void'), terminal(6, 'void', 300),
        ]),
    }
}
