// @ts-check

/** @typedef {ReturnType<typeof import('./blackjackExplorer.js').buildBlackjackExplorer>} Explorer */
/** @typedef {Explorer['rounds'][number]} Round */
/** @typedef {'attempt'|'confirmed'} Certainty */
/** @typedef {'active'|'acknowledged'|'resolved'} State */
/** @typedef {'warning'|'high'|'critical'} Severity */
/** @typedef {keyof typeof policies} Code */
/** @typedef {keyof typeof faultCodes} FaultKind */
/** @typedef {import('./schema.js').Coverage} Coverage */
/** @typedef {Readonly<{epoch: string, cutRevision: number, roundId: string|null, operationId: string|null,
 * factId: string, kind: FaultKind, certainty: Certainty, observedAtMs: number|null}>} Signal */
/** @typedef {Readonly<{source: 'signal'|'authority'|'reconciliation', epoch: string|null, cutRevision: number,
 * eventId: string|null, factId: string|null, sequence: number|null, revision: number|null, observedAtMs: number|null,
 * certainty: Certainty, coverage: Coverage|null, residualCents: number|null}>} Evidence */
/** @typedef {Readonly<Pick<Round, 'disposition'|'acceptedStakeCents'|'committedGrossCents'|'determinedDueCents'>>} Obligation */
/** @typedef {Readonly<{incidentId: string, code: Code, severity: Severity, certainty: Certainty, epoch: string|null,
 * roundId: string|null, operationId: string|null, firstSeenMs: number|null, lastSeenMs: number|null,
 * ageMs: number|null, evidence: readonly Evidence[], state: State, owner: string, resolutionCondition: string,
 * obligation: Obligation|null}>} Incident */
/** @typedef {Readonly<{incidentId: string, state: State}>} Triage */

// Attempts warn without proving corruption. Confirmed blocked/unknown completion or invariant
// violations warrant investigation; proven duplicate durable settlement and exact nonzero wallet
// residual are critical. A storage refusal alone is operational, and missing coverage is not a diff.
/** @satisfies {Record<string, readonly [Severity, string, string]>} */
const policies = /** @type {const} */ ({
    NATURAL_FINISH_OVERDUE: ['high', 'Blackjack lifecycle owner', 'Verify the terminal status of the original accepted natural with authority evidence.'],
    MANDATORY_DRAW_EXHAUSTED: ['high', 'Blackjack lifecycle owner', 'Verify the mandatory draw and original obligation under the approved lifecycle policy.'],
    ARITHMETIC_RANGE: ['high', 'Practice-credit authority owner', 'Verify representable arithmetic and the retained authority effects at the affected scope.'],
    DUPLICATE_SETTLEMENT: ['critical', 'Practice-credit authority owner', 'Reconcile durable settlement records for the original obligation; distinguish delivery attempts from effects.'],
    RECONCILIATION_DIFF: ['critical', 'Practice-credit authority owner', 'Explain the exact residual with independently observed boundaries and authorized cut effects.'],
    ILLEGAL_TRANSITION: ['high', 'Blackjack lifecycle owner', 'Verify the original authorized phase, revision and effects of the transition.'],
    UNKNOWN_COMPLETION: ['high', 'Practice-credit authority owner', 'Obtain authoritative completion evidence for the original scope.'],
    REPLAY_MISMATCH: ['high', 'Practice-credit authority owner', 'Verify identity and retained facts against authorized replay inputs.'],
    STORAGE_FAILURE: ['warning', 'Authority storage owner', 'Verify storage availability and authoritative readback; separately establish whether an obligation was accepted.'],
    COVERAGE_GAP: ['warning', 'Observatory evidence owner', 'Supply missing same-epoch evidence or retain the explicit incomplete disposition.'],
})

const faultCodes = /** @type {const} */ ({
    'mandatory-draw-missing': 'MANDATORY_DRAW_EXHAUSTED',
    'unsafe-arithmetic': 'ARITHMETIC_RANGE',
    'settlement-conflict': 'DUPLICATE_SETTLEMENT',
    'illegal-transition': 'ILLEGAL_TRANSITION',
    'replay-conflict': 'REPLAY_MISMATCH',
    'storage-failure': 'STORAGE_FAILURE',
    'sequence-gap': 'COVERAGE_GAP',
})
const signalKeys = ['epoch', 'cutRevision', 'roundId', 'operationId', 'factId', 'kind', 'certainty', 'observedAtMs']
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,127}$/
/** @type {ReadonlySet<Coverage>} */
const coverageValues = new Set(['complete-within-cut', 'partial', 'capped', 'stale', 'absent', 'corrupt', 'unsupported', 'unknown'])
/** @type {Record<State, number>} */
const triagePriority = { resolved: 0, acknowledged: 1, active: 2 }

/** @param {unknown} value @returns {value is string} */
const isId = value => typeof value === 'string' && idPattern.test(value)
/** @param {unknown} value @returns {value is number} */
const isTime = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
/** @param {unknown} value @returns {value is State} */
const isState = value => value === 'active' || value === 'acknowledged' || value === 'resolved'
/** @param {unknown} value @returns {value is Certainty} */
const isCertainty = value => value === 'attempt' || value === 'confirmed'
/** @param {string} a @param {string} b */
const compareId = (a, b) => a < b ? -1 : a > b ? 1 : 0

/** @param {Signal} signal */
function validateSignal(signal) {
    if (!signal || typeof signal !== 'object' ||
        (Object.getPrototypeOf(signal) !== Object.prototype && Object.getPrototypeOf(signal) !== null) ||
        Reflect.ownKeys(signal).length !== signalKeys.length || signalKeys.some(key =>
            !Object.hasOwn(Object.getOwnPropertyDescriptor(signal, key) ?? {}, 'value')) ||
        !isId(signal.epoch) || !isTime(signal.cutRevision) || !isId(signal.factId) ||
        (signal.roundId !== null && !isId(signal.roundId)) || (signal.operationId !== null && !isId(signal.operationId)) ||
        typeof signal.kind !== 'string' || !Object.hasOwn(faultCodes, signal.kind) || !isCertainty(signal.certainty) ||
        (signal.observedAtMs !== null && !isTime(signal.observedAtMs))) {
        throw new TypeError('Invalid Observatory fault observation')
    }
}

/** @param {Pick<Evidence, 'source'|'epoch'|'cutRevision'> & Partial<Evidence>} input @returns {Evidence} */
function reference({ source, epoch, cutRevision, eventId = null, factId = null, sequence = null, revision = null,
    observedAtMs = null, certainty = 'confirmed', coverage = null, residualCents = null }) {
    return Object.freeze({ source, epoch, cutRevision, eventId, factId, sequence, revision, observedAtMs,
        certainty, coverage, residualCents })
}

/**
 * Re-project previous console references rather than copying arbitrary prior data. Only the
 * current explorer determines reported obligations; prior state cannot supply a ledger amount.
 * @param {Evidence} fact @param {Code} code @param {string} epoch @param {number} cutRevision
 */
function priorReference(fact, code, epoch, cutRevision) {
    if (!fact || !isTime(fact.cutRevision) || fact.cutRevision > cutRevision || !isCertainty(fact.certainty) ||
        (fact.observedAtMs !== null && !isTime(fact.observedAtMs))) return null
    const { source, eventId, factId, sequence, revision, observedAtMs, certainty, coverage, residualCents } = fact
    const revisionAtCut = fact.cutRevision
    switch (source) {
        case 'signal':
            if (fact.epoch !== epoch || !isId(factId) || !Object.values(faultCodes).some(value => value === code)) return null
            return reference({ source, epoch, cutRevision: revisionAtCut, factId, observedAtMs, certainty })
        case 'authority':
            if (!isId(eventId) || certainty !== 'confirmed') return null
            if (code === 'NATURAL_FINISH_OVERDUE' && fact.epoch === epoch && isTime(observedAtMs) &&
                isTime(sequence) && isTime(revision) && revision <= revisionAtCut) {
                return reference({ source, epoch, cutRevision: revisionAtCut, eventId, sequence, revision, observedAtMs })
            }
            if (code === 'UNKNOWN_COMPLETION' && fact.epoch === epoch) {
                return reference({ source, epoch, cutRevision: revisionAtCut, eventId, observedAtMs })
            }
            return null
        case 'reconciliation':
            if (fact.epoch !== epoch || certainty !== 'confirmed' || (coverage !== null && !coverageValues.has(coverage))) return null
            if (code === 'RECONCILIATION_DIFF' && coverage === 'complete-within-cut' &&
                residualCents !== null && Number.isSafeInteger(residualCents) && residualCents !== 0) {
                return reference({ source, epoch, cutRevision: revisionAtCut, coverage, residualCents })
            }
            return code === 'COVERAGE_GAP' || code === 'ARITHMETIC_RANGE'
                ? reference({ source, epoch, cutRevision: revisionAtCut, coverage }) : null
        default: return null
    }
}

/** @typedef {{incidentId: string, code: Code, epoch: string|null, roundId: string|null, operationId: string|null,
 * facts: Map<string, Evidence>, observations: Map<string, Evidence>, priorState: State|null, changed: boolean}} Bucket */

/**
 * Classifies retained synthetic evidence only. Fault IDs must be sanitized aliases (never error
 * text or raw identifiers). A confirmed settlement conflict requires an explicit fixture witness,
 * since OBS-03 correctly rejects a second durable terminal; retries cannot establish one.
 * A natural alerts only at or beyond an explicitly supplied latency threshold, measured between
 * synthetic times and backed by a durable due observation on an accepted pending/blocked round.
 * No timer default, sequence inference, recovery action, wallet arithmetic or external reads.
 * @param {{explorer: Explorer, signals?: readonly Signal[], prior?: readonly Incident[],
 * triage?: readonly Triage[], nowMs?: number|null, naturalFinishThresholdMs?: number|null}} input
 * @returns {readonly Incident[]}
 */
export function classifyIntegrityIncidents({ explorer, signals = [], prior = [], triage = [], nowMs = null,
    naturalFinishThresholdMs = null }) {
    if ((nowMs !== null && !isTime(nowMs)) || (naturalFinishThresholdMs !== null && !isTime(naturalFinishThresholdMs))) {
        throw new TypeError('Invalid Observatory incident clock or threshold')
    }
    const { epoch, cutRevision, rounds, unlinkedAuthority, reconciliation } = explorer
    /** @type {Map<string, Bucket>} */
    const byIncident = new Map()
    /** @param {Code} code @param {string|null} scopeEpoch @param {string|null} roundId @param {string|null} operationId */
    const identity = (code, scopeEpoch, roundId, operationId) => JSON.stringify([code, scopeEpoch, roundId, operationId])
    /** @param {Code} code @param {string|null} roundId @param {string|null} operationId @param {Evidence} fact
     * @param {State|null} [priorState] */
    function add(code, roundId, operationId, fact, priorState = null) {
        // Do not claim an epoch for an unscoped observation or reuse its triage after replacement.
        const incidentId = fact.epoch === null
            ? JSON.stringify([code, null, epoch, cutRevision, fact.eventId])
            : identity(code, fact.epoch, roundId, operationId)
        let bucket = byIncident.get(incidentId)
        if (!bucket) {
            bucket = { incidentId, code, epoch: fact.epoch, roundId, operationId, facts: new Map(), observations: new Map(),
                priorState: null, changed: false }
            byIncident.set(incidentId, bucket)
        }
        if (priorState !== null && (bucket.priorState === null || triagePriority[priorState] > triagePriority[bucket.priorState])) {
            bucket.priorState = priorState
        }
        // Certainty is part of the observation: a later explicit confirmation may coexist with
        // the earlier attempt, but delivering the same observation again doesn't manufacture age.
        const key = JSON.stringify([fact.source, fact.eventId ?? fact.factId ?? fact.cutRevision, fact.certainty])
        const observationKey = `${fact.cutRevision}:${key}`
        const observation = bucket.observations.get(observationKey)
        if (observation && JSON.stringify(observation) !== JSON.stringify(fact)) {
            throw new TypeError('Conflicting Observatory incident source reference')
        }
        if (!observation) bucket.observations.set(observationKey, fact)
        const previous = bucket.facts.get(key)
        if (!previous) {
            bucket.facts.set(key, fact)
            if (priorState === null) bucket.changed = true
        } else if (fact.cutRevision < previous.cutRevision) {
            bucket.facts.set(key, fact)
        }
    }

    /** @type {Map<string, {code: Code, roundId: string|null, operationId: string|null, fact: Evidence}>} */
    const currentAuthority = new Map()
    /** @type {Map<string, Round>} */
    const byRound = new Map()
    /** @type {Map<string, Round|null>} */
    const byDurableOperation = new Map()
    for (const round of rounds) {
        byRound.set(round.roundId, round)
        let acceptedSequence = null
        for (const event of round.timeline) {
            const { operationId, eventId, sequence, revision, clockProvenance } = event
            if (event.phase === 'accepted-start') acceptedSequence = sequence
            const durable = sequence !== null && revision !== null
            const observedAtMs = clockProvenance.kind === 'synthetic' ? clockProvenance.timestampMs : null
            if (durable && operationId !== null) {
                const linked = byDurableOperation.get(operationId)
                byDurableOperation.set(operationId, linked === undefined || linked === round ? round : null)
            }
            if (event.phase === 'unknown') {
                currentAuthority.set(eventId, { code: 'UNKNOWN_COMPLETION', roundId: round.roundId, operationId,
                    fact: reference({ source: 'authority', epoch, cutRevision, eventId, observedAtMs }) })
            }
            if (durable && acceptedSequence !== null && sequence > acceptedSequence &&
                event.phase === 'settlement-due' && event.details?.natural === true &&
                (round.disposition === 'pending' || round.disposition === 'blocked') &&
                nowMs !== null && naturalFinishThresholdMs !== null && observedAtMs !== null &&
                nowMs >= observedAtMs && nowMs - observedAtMs >= naturalFinishThresholdMs) {
                currentAuthority.set(eventId, { code: 'NATURAL_FINISH_OVERDUE', roundId: round.roundId, operationId,
                    fact: reference({ source: 'authority', epoch, cutRevision, eventId, sequence, revision, observedAtMs }) })
            }
        }
    }
    for (const event of unlinkedAuthority) {
        if (event.payload.kind !== 'unknown') continue
        const observedAtMs = event.epoch !== null && event.clockProvenance.kind === 'synthetic'
            ? event.clockProvenance.timestampMs : null
        currentAuthority.set(event.eventId, { code: 'UNKNOWN_COMPLETION', roundId: null, operationId: null,
            fact: reference({ source: 'authority', epoch: event.epoch, cutRevision, eventId: event.eventId, observedAtMs }) })
    }
    // Keep current same-epoch attribution ahead of prior guesses; don't carry unscoped evidence.
    /** @type {Map<string, string>} */
    const priorAttribution = new Map()
    for (const item of prior) {
        if (!item || item.epoch !== epoch || !Object.hasOwn(policies, item.code) || !isState(item.state) ||
            (item.roundId !== null && !isId(item.roundId)) || (item.operationId !== null && !isId(item.operationId)) ||
            item.incidentId !== identity(item.code, epoch, item.roundId, item.operationId)) continue
        for (const fact of item.evidence) {
            const safe = priorReference(fact, item.code, epoch, cutRevision)
            if (safe === null) continue
            if (safe.source === 'authority' && safe.eventId !== null) {
                const current = currentAuthority.get(safe.eventId)
                if (current?.fact.epoch === epoch) {
                    if (current.code !== item.code || current.roundId !== item.roundId || current.operationId !== item.operationId) continue
                } else {
                    const owner = priorAttribution.get(safe.eventId)
                    if (owner !== undefined && owner !== item.incidentId) throw new TypeError('Conflicting Observatory authority attribution')
                    priorAttribution.set(safe.eventId, item.incidentId)
                }
            }
            add(item.code, item.roundId, item.operationId, safe, item.state)
        }
    }
    for (const { code, roundId, operationId, fact } of currentAuthority.values()) add(code, roundId, operationId, fact)
    for (const signal of signals) {
        validateSignal(signal)
        if (signal.epoch !== epoch || signal.cutRevision !== cutRevision) continue
        if (signal.kind === 'settlement-conflict' && signal.roundId === null && signal.operationId === null && signal.certainty === 'confirmed') {
            throw new TypeError('Confirmed Observatory settlement conflict requires affected identity')
        }
        add(faultCodes[signal.kind], signal.roundId, signal.operationId, reference({ source: 'signal', epoch, cutRevision,
            factId: signal.factId, certainty: signal.certainty, observedAtMs: signal.observedAtMs }))
    }

    // A reconciliation residual has cut scope; it cannot be assigned to an individual round.
    const coverage = reconciliation?.coverage ?? null
    const residualCents = reconciliation?.residualCents ?? null
    const reconciliationReference = { source: /** @type {const} */ ('reconciliation'), epoch, cutRevision, coverage }
    if (reconciliation === null || residualCents === null || reconciliation.status === 'incomplete') {
        add('COVERAGE_GAP', null, null, reference(reconciliationReference))
    } else if (residualCents !== 0) {
        add('RECONCILIATION_DIFF', null, null, reference({ ...reconciliationReference, residualCents }))
    }
    if (explorer.reconciliationArithmeticRange) {
        add('ARITHMETIC_RANGE', null, null, reference(reconciliationReference))
    }

    /** @type {Map<string, State>} */
    const explicitStates = new Map()
    for (const entry of triage) {
        if (!entry || !byIncident.has(entry.incidentId) || !isState(entry.state)) continue
        const previous = explicitStates.get(entry.incidentId)
        if (previous === undefined || triagePriority[entry.state] > triagePriority[previous]) {
            explicitStates.set(entry.incidentId, entry.state)
        }
    }

    /** @type {Incident[]} */
    const incidents = []
    for (const bucket of byIncident.values()) {
        const { incidentId, code, roundId, operationId } = bucket
        const evidence = Object.freeze([...bucket.facts.entries()]
            .sort(([a, x], [b, y]) => x.cutRevision - y.cutRevision || compareId(a, b)).map(([, fact]) => fact))
        /** @type {Certainty} */
        let certainty = 'attempt'
        let firstSeenMs = null
        let lastSeenMs = null
        for (const fact of evidence) {
            if (fact.certainty === 'confirmed') certainty = 'confirmed'
            const time = fact.observedAtMs
            if (time === null) continue
            if (firstSeenMs === null || time < firstSeenMs) firstSeenMs = time
            if (lastSeenMs === null || time > lastSeenMs) lastSeenMs = time
        }
        const ageMs = nowMs === null || firstSeenMs === null || lastSeenMs === null || nowMs < lastSeenMs
            ? null : nowMs - firstSeenMs
        const [confirmedSeverity, owner, resolutionCondition] = policies[code]
        const state = explicitStates.get(incidentId) ?? (bucket.changed && bucket.priorState === 'resolved'
            ? 'active' : bucket.priorState ?? 'active')
        const operationRound = operationId === null ? undefined : byDurableOperation.get(operationId)
        const round = roundId === null ? operationRound
            : operationRound === undefined || operationRound?.roundId === roundId ? byRound.get(roundId) : null
        const obligation = round ? Object.freeze({ disposition: round.disposition, acceptedStakeCents: round.acceptedStakeCents,
            committedGrossCents: round.committedGrossCents, determinedDueCents: round.determinedDueCents }) : null
        incidents.push(Object.freeze({ incidentId, code, severity: certainty === 'confirmed' ? confirmedSeverity : 'warning',
            certainty, epoch: bucket.epoch, roundId, operationId, firstSeenMs, lastSeenMs, ageMs, evidence, state, owner, resolutionCondition, obligation }))
    }
    return Object.freeze(incidents.sort((a, b) => compareId(a.incidentId, b.incidentId)))
}
