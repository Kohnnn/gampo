// @ts-check
import { exactKeys, identifier, record, safeInteger } from './eventTaxonomy.js'
import { reconcilePracticeCredits } from './reconciliation.js'

/** @typedef {Parameters<typeof reconcilePracticeCredits>[0]['cut']} Cut */
/** @typedef {Omit<Parameters<typeof reconcilePracticeCredits>[0], 'cut'>} ReconciliationOptions */
/** @typedef {import('./schema.js').AuthorityEvent} AuthorityEvent */
/** @typedef {import('./schema.js').ClockProvenance} ClockProvenance */
/** @typedef {'requested'|'admitted'|'player-action'|'dealer-phase'|'settlement-due'|'blocked'} Stage */
/** @typedef {Stage|'accepted-start'|'committed-terminal'|Exclude<AuthorityEvent['payload']['kind'], 'committed'>} Phase */
/** @typedef {Readonly<{rank: '2'|'3'|'4'|'5'|'6'|'7'|'8'|'9'|'10'|'J'|'Q'|'K'|'A', suit: 'S'|'H'|'D'|'C'}>} Card */
/** @typedef {Readonly<{
 * rules?: Readonly<{decks: 1|2|4|6|8, dealerHitsSoft17: boolean}>,
 * playerCards?: readonly Card[], dealerPublicCards?: readonly Card[],
 * action?: 'deal'|'hit'|'stand'|'split'|'double'|'surrender'|'insurance-accept'|'insurance-decline',
 * handResult?: 'natural'|'win'|'loss'|'push'|'bust'|'surrender',
 * handStakeCents?: number, handGrossCents?: number, sideStakeCents?: number, sideGrossCents?: number,
 * natural?: boolean, dueCents?: number
 * }>} Details */
/** @typedef {Readonly<{
 * epoch: string, cutRevision: number, source: 'authority'|'diagnostic', eventId: string, roundId: string,
 * operationId?: string|null, handId?: string|null, creditRecordId?: string|null, phase?: Stage, details?: Details
 * }>} Annotation */
/** @typedef {{roundId: string, operationId: string|null, handId: string|null, creditRecordId: string|null, phase: Stage|null, details: Details|null}} Link */
/** @typedef {Readonly<{eventId: string, operationId: string|null, phase: Phase|null, clockProvenance: ClockProvenance}>} Timing */
/** @typedef {Readonly<Timing & {handId: string|null, creditRecordId: string|null, sequence: number|null, revision: number|null, details: Details|null}>} Entry */
/** @typedef {{timeline: Entry[], diagnosticTiming: Timing[], acceptedSequence: number|null, acceptedStakeCents: number|null,
 * settled: boolean, committedGrossCents: number|null, pending: boolean, blocked: boolean, determinedDueCents: number|null}} Round */

const inputFields = ['cut']
const annotationFields = ['epoch', 'cutRevision', 'source', 'eventId', 'roundId']
const annotationOptions = ['operationId', 'handId', 'creditRecordId', 'phase', 'details']
const detailFields = ['rules', 'playerCards', 'dealerPublicCards', 'action', 'handResult', 'handStakeCents', 'handGrossCents', 'sideStakeCents', 'sideGrossCents', 'natural', 'dueCents']
const reconciliationFields = ['openingCents', 'closingCents', 'coverage', 'commandEffects']
/** @type {ReadonlySet<Stage>} */
const stages = new Set(['requested', 'admitted', 'player-action', 'dealer-phase', 'settlement-due', 'blocked'])
/** @type {ReadonlySet<Card['rank']>} */
const ranks = new Set(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'])
/** @type {ReadonlySet<Card['suit']>} */
const suits = new Set(['S', 'H', 'D', 'C'])
/** @type {ReadonlySet<NonNullable<Details['action']>>} */
const actions = new Set(['deal', 'hit', 'stand', 'split', 'double', 'surrender', 'insurance-accept', 'insurance-decline'])
/** @type {ReadonlySet<NonNullable<Details['handResult']>>} */
const results = new Set(['natural', 'win', 'loss', 'push', 'bust', 'surrender'])
/** @type {ReadonlySet<NonNullable<Details['rules']>['decks']>} */
const deckCounts = new Set([1, 2, 4, 6, 8])

/** @param {unknown} input @param {string[]} required @param {string[]} optional */
function fields(input, required, optional) {
    const value = record(input)
    exactKeys(value, [...required, ...optional.filter(key => Object.hasOwn(value, key))])
    return value
}

/** @param {unknown} input @returns {readonly unknown[]} */
function list(input) {
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype
        || Reflect.ownKeys(input).length !== input.length + 1) {
        throw new TypeError('Invalid Blackjack fixture list')
    }
    return input
}

/** @param {readonly unknown[]} values @param {number} index */
function item(values, index) {
    const descriptor = Object.getOwnPropertyDescriptor(values, index)
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new TypeError('Invalid Blackjack fixture list')
    return descriptor.value
}

/** @template T @param {unknown} value @param {ReadonlySet<T>} allowed @returns {T} */
function oneOf(value, allowed) {
    const member = /** @type {T} */ (value)
    if (!allowed.has(member)) throw new TypeError('Invalid Blackjack fixture value')
    return member
}

/** @param {unknown} value */
function bool(value) {
    if (typeof value !== 'boolean') throw new TypeError('Invalid Blackjack fixture value')
    return value
}

/** @param {Record<string, unknown>} row @param {string} key */
function optionalId(row, key) {
    return !Object.hasOwn(row, key) || row[key] === null ? null : identifier(row[key])
}

/** @param {unknown} input @returns {readonly Card[]} */
function cards(input) {
    const values = list(input)
    /** @type {Card[]} */
    const normalized = []
    for (let i = 0; i < values.length; i++) {
        const card = record(item(values, i))
        exactKeys(card, ['rank', 'suit'])
        normalized.push(Object.freeze({ rank: oneOf(card.rank, ranks), suit: oneOf(card.suit, suits) }))
    }
    return Object.freeze(normalized)
}

/** @param {unknown} input @returns {Details} */
function publicDetails(input) {
    const value = fields(input, [], detailFields)
    /** @type {{-readonly [Key in keyof Details]: Details[Key]}} */
    const details = {}
    // Canonical field order makes equivalent duplicate links independent of input key order.
    for (const key of detailFields) {
        if (!Object.hasOwn(value, key)) continue
        const field = value[key]
        switch (key) {
            case 'rules': {
                const rules = record(field)
                exactKeys(rules, ['decks', 'dealerHitsSoft17'])
                details.rules = Object.freeze({ decks: oneOf(rules.decks, deckCounts), dealerHitsSoft17: bool(rules.dealerHitsSoft17) })
                break
            }
            case 'playerCards':
            case 'dealerPublicCards': details[key] = cards(field); break
            case 'action': details.action = oneOf(field, actions); break
            case 'handResult': details.handResult = oneOf(field, results); break
            case 'natural': details.natural = bool(field); break
            case 'dueCents':
            case 'handStakeCents':
            case 'handGrossCents':
            case 'sideStakeCents':
            case 'sideGrossCents': details[key] = safeInteger(field); break
        }
    }
    return Object.freeze(details)
}

/** @param {Map<string, Link>} links @param {string} eventId @param {Link} link */
function addLink(links, eventId, link) {
    const previous = links.get(eventId)
    if (!previous) links.set(eventId, link)
    else if (JSON.stringify(previous) !== JSON.stringify(link)) throw new TypeError('Conflicting Blackjack fixture link')
}

/** @param {AuthorityEvent} event */
function milestoneRoundId({ payload }) {
    return payload.kind === 'committed' && 'roundId' in payload ? payload.roundId : null
}

/** @param {AuthorityEvent} event @param {Link|undefined} link @returns {Phase|null} */
function authorityPhase({ payload }, link) {
    if (payload.kind !== 'committed') return payload.kind
    switch (payload.milestone) {
        case 'stage': return link?.phase ?? null
        case 'accepted-start': return 'accepted-start'
        case 'settled-result': return 'committed-terminal'
        case 'command-final': return null
    }
}

/** @param {Details|null} details @param {Phase|null} phase @param {boolean} afterAcceptance @returns {Details|null} */
function committedDetails(details, phase, afterAcceptance) {
    if (!details) return null
    const { dealerPublicCards, dueCents } = details
    if (dealerPublicCards && dealerPublicCards.length > 1 && phase !== 'committed-terminal'
        && !(afterAcceptance && (phase === 'dealer-phase' || phase === 'settlement-due'))) {
        throw new TypeError('Blackjack dealer cards are not public at this phase')
    }
    if (phase === 'requested' || phase === 'admitted') {
        const observation = { ...details }
        delete observation.handResult
        delete observation.handStakeCents
        delete observation.handGrossCents
        delete observation.sideStakeCents
        delete observation.sideGrossCents
        delete observation.natural
        delete observation.dueCents
        return Object.freeze(observation)
    }
    if (dueCents === undefined || phase === 'settlement-due') return details
    const observation = { ...details }
    delete observation.dueCents
    return Object.freeze(observation)
}

/** @returns {Round} */
function emptyRound() {
    return {
        timeline: [], diagnosticTiming: [], acceptedSequence: null, acceptedStakeCents: null,
        settled: false, committedGrossCents: null, pending: false, blocked: false, determinedDueCents: null,
    }
}

/** @param {Round} round @param {AuthorityEvent} event @param {Link|undefined} link */
function appendAuthority(round, event, link) {
    const { eventId, clockProvenance, sequence, revision, payload } = event
    const committed = payload.kind === 'committed'
    const phase = authorityPhase(event, link)
    const afterAcceptance = round.acceptedSequence !== null && sequence !== null && sequence > round.acceptedSequence
    const details = committed ? committedDetails(link?.details ?? null, phase, afterAcceptance) : null
    round.timeline.push(Object.freeze({
        eventId, operationId: link?.operationId ?? null,
        handId: sequence !== null ? link?.handId ?? null : null,
        creditRecordId: committed && phase !== 'requested' && phase !== 'admitted' ? link?.creditRecordId ?? null : null,
        sequence, revision, phase, clockProvenance, details,
    }))

    // Retained sequence is authoritative; clock ordering and attempts cannot create an obligation.
    if (payload.kind !== 'committed') return
    switch (payload.milestone) {
        case 'accepted-start':
            round.acceptedSequence = sequence
            round.acceptedStakeCents = payload.stakeCents
            break
        case 'settled-result':
            round.settled = true
            round.committedGrossCents = payload.grossCents
            break
        case 'stage':
            if (!afterAcceptance || round.settled) break
            if (phase === 'blocked') round.blocked = true
            if (phase === 'settlement-due') {
                round.pending = true
                if (details?.dueCents !== undefined) round.determinedDueCents = details.dueCents
            }
            break
    }
}

/**
 * Projects retained public Blackjack fixtures over the exact OBS-03 cut. This
 * reads no game/authority writer, store, clock, or RNG; it cannot replay a round.
 * Annotation IDs are synthetic aliases. Non-authority timing cannot nominate
 * authoritative facts, and reconciliation never uses any Blackjack enrichment.
 * @param {{cut: Cut, annotations?: readonly Annotation[], reconciliation?: ReconciliationOptions}} input
 */
export function buildBlackjackExplorer(input) {
    const options = fields(input, inputFields, ['annotations', 'reconciliation'])
    const cut = /** @type {Cut} */ (options.cut)
    const { epoch, cutRevision, streams } = cut
    const annotations = Object.hasOwn(options, 'annotations') && options.annotations !== undefined ? list(options.annotations) : []
    const { openingCents, closingCents, coverage, commandEffects } =
        Object.hasOwn(options, 'reconciliation') && options.reconciliation !== undefined
            ? /** @type {ReconciliationOptions} */ (fields(options.reconciliation, [], reconciliationFields)) : {}
    if (commandEffects !== undefined) {
        const effects = list(commandEffects)
        for (let i = 0; i < effects.length; i++) item(effects, i)
    }
    /** @type {Map<string, Link>} */
    const authority = new Map()
    /** @type {Map<string, Link>} */
    const diagnostics = new Map()
    for (let i = 0; i < annotations.length; i++) {
        const row = fields(item(annotations, i), annotationFields, annotationOptions)
        if (identifier(row.epoch) !== epoch || safeInteger(row.cutRevision) !== cutRevision) {
            throw new TypeError('Foreign Blackjack fixture link')
        }
        if (row.source !== 'authority' && row.source !== 'diagnostic') throw new TypeError('Invalid Blackjack fixture source')
        addLink(row.source === 'authority' ? authority : diagnostics, identifier(row.eventId), {
            roundId: identifier(row.roundId), operationId: optionalId(row, 'operationId'),
            handId: optionalId(row, 'handId'), creditRecordId: optionalId(row, 'creditRecordId'),
            phase: Object.hasOwn(row, 'phase') ? oneOf(row.phase, stages) : null,
            details: Object.hasOwn(row, 'details') ? publicDetails(row.details) : null,
        })
    }

    /** @type {Map<string, Round>} */
    const rounds = new Map()
    // First validate authority nominations so every nominated round includes all
    // its retained milestones, even when a milestone predates the nominating link.
    if (authority.size) {
        for (const event of streams.authority) {
            const link = authority.get(event.eventId)
            if (!link) continue
            const durableRoundId = milestoneRoundId(event)
            if (event.epoch !== epoch || (durableRoundId !== null && durableRoundId !== link.roundId)
                || (event.payload.kind === 'committed' && event.payload.milestone === 'command-final')) {
                throw new TypeError('Invalid Blackjack authority link')
            }
            if (!rounds.has(link.roundId)) rounds.set(link.roundId, emptyRound())
        }
    }

    /** @type {AuthorityEvent[]} */
    const unlinkedAuthority = []
    for (const event of streams.authority) {
        const link = authority.get(event.eventId)
        authority.delete(event.eventId)
        const roundId = milestoneRoundId(event) ?? link?.roundId
        const round = roundId === undefined ? undefined : rounds.get(roundId)
        if (round) appendAuthority(round, event, link)
        else unlinkedAuthority.push(event)
    }
    if (authority.size) throw new TypeError('Blackjack authority link lacks a same-source event')

    if (diagnostics.size) {
        for (const event of streams.diagnostics) {
            const link = diagnostics.get(event.eventId)
            if (!link) continue
            let round = rounds.get(link.roundId)
            if (!round) rounds.set(link.roundId, round = emptyRound())
            round.diagnosticTiming.push(Object.freeze({
                eventId: event.eventId, operationId: link.operationId, phase: link.phase, clockProvenance: event.clockProvenance,
            }))
            diagnostics.delete(event.eventId)
        }
        if (diagnostics.size) throw new TypeError('Blackjack diagnostic link lacks a same-source event')
    }

    let reconciliationArithmeticRange = false
    /** @type {ReturnType<typeof reconcilePracticeCredits>|null} */
    let reconciliation = null
    try {
        reconciliation = reconcilePracticeCredits({ cut, openingCents, closingCents, coverage, commandEffects })
    } catch (error) {
        if (!(error instanceof RangeError)) throw error
        reconciliationArithmeticRange = true
    }
    const roundRows = [...rounds.keys()].sort().map(roundId => {
        const round = /** @type {Round} */ (rounds.get(roundId))
        const disposition = round.settled ? 'settled' : round.blocked ? 'blocked' : round.pending ? 'pending' : 'unknown'
        return Object.freeze({
            roundId,
            disposition,
            acceptedStakeCents: round.acceptedStakeCents,
            committedGrossCents: round.committedGrossCents,
            // Earlier due observations remain in the timeline, not the outstanding amount.
            determinedDueCents: round.settled ? null : round.determinedDueCents,
            timeline: Object.freeze(round.timeline),
            diagnosticTiming: Object.freeze(round.diagnosticTiming),
            replayStatus: /** @type {const} */ ('unavailable'),
        })
    })
    return Object.freeze({
        epoch, cutRevision, rounds: Object.freeze(roundRows),
        reconciliation, reconciliationArithmeticRange,
        legacyStatus: streams.legacyWallet.length || streams.legacyGame.length ? /** @type {const} */ ('legacy-unjoined') : null,
        unlinkedAuthority: Object.freeze(unlinkedAuthority),
    })
}
