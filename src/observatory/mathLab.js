// @ts-check
import { exactKeys, identifier, record, safeInteger } from './eventTaxonomy.js'
import { createSeededRandom, round2, scoreBlackjackHand } from '../utils/simulationMath.js'

/** @typedef {import('./schema.js').Coverage} Coverage */
/** @typedef {typeof handOutcomes[number]} HandOutcome */
/** @typedef {typeof roundOutcomes[number]} RoundOutcome */
/** @typedef {typeof netOutcomes[number]} NetOutcome */
/** @typedef {typeof actions[number]} Action */
/** @typedef {typeof sideKinds[number]} SideKind */
/** @typedef {typeof metricKeys[number]} Metric */
/** @typedef {{stakeCents: number, grossCents: number}} Money */
/** @typedef {Readonly<{key: string, modelKey: string, rulesKey: string, kind: 'synthetic-settled-fixture'|'synthetic-simulation'}>} Cohort */
/** @typedef {{roundCount: number, totals: Money, netOutcomes: Record<NetOutcome, number>}} Accounting */
/** @typedef {{totals: Money, units: number, missingShoeUnits: number, byShoe: Map<string|number, Money>}} Sample */
/** @typedef {typeof import('../utils/sessionInsights.js').buildSessionInsights} SessionInsightsOracle */

const schemaVersion = 1
const complete = 'complete-within-cut'
const maxRounds = 10_000
const fixtureKind = 'synthetic-settled-fixture'
const simulationCohort = Object.freeze(/** @type {const} */ ({
    kind: 'synthetic-simulation', key: 'offline-blackjack-simulation-v1',
    modelKey: 'single-player-monte-carlo-v1', rulesKey: 'fresh-single-deck-s17-3to2-v1',
}))
const coverageValues = new Set([complete, 'partial', 'capped', 'stale', 'absent', 'corrupt', 'unsupported', 'unknown'])
const handOutcomes = /** @type {const} */ (['natural', 'win', 'loss', 'push', 'bust', 'surrender'])
const roundOutcomes = /** @type {const} */ ([...handOutcomes, 'mixed'])
const netOutcomes = /** @type {const} */ (['win', 'loss', 'push'])
const actions = /** @type {const} */ (['deal', 'hit', 'stand', 'split', 'double', 'surrender', 'insurance-accept', 'insurance-decline'])
const sideKinds = /** @type {const} */ (['insurance', 'perfect-pairs', '21-plus-3', 'other'])
const metricKeys = /** @type {const} */ (['rtp', 'naturalRate', 'dealerBustRate', 'sideRtp'])
const basisKeys = /** @type {const} */ (['nominal', 'effective', 'theoretical', 'observed'])
const versionSuffix = /(?:^|[-:._/])v[1-9]\d*(?:\.\d+){0,2}$/
const cohortKeys = ['kind', 'key', 'modelKey', 'rulesKey']
const roundKeys = ['cohortKey', 'modelKey', 'rulesKey', 'roundId', 'shoeId', 'dealer', 'hands', 'sideBets']
const handKeys = ['outcome', 'stakeCents', 'grossCents', 'actions']
const sideKeys = ['kind', 'stakeCents', 'grossCents']

/** @param {unknown} input @param {string[]} required @param {readonly string[]} [optional] */
function fields(input, required, optional) {
    const row = record(input)
    exactKeys(row, optional ? [...required, ...optional.filter(key => Object.hasOwn(row, key))] : required)
    return row
}

/** @param {unknown} input @param {number} max @param {number} [min] @returns {readonly unknown[]} */
function list(input, max, min = 0) {
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype || input.length < min
        || input.length > max || Reflect.ownKeys(input).length !== input.length + 1) {
        throw new TypeError('Invalid Math Lab fixture list')
    }
    return input
}

/** @param {readonly unknown[]} values @param {number} index @returns {unknown} */
function item(values, index) {
    const descriptor = Object.getOwnPropertyDescriptor(values, index)
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new TypeError('Invalid Math Lab fixture list item')
    return descriptor.value
}

/** @template T @param {unknown} value @param {readonly T[]} allowed @returns {T} */
function oneOf(value, allowed) {
    const member = /** @type {T} */ (value)
    if (!allowed.includes(member)) throw new TypeError('Invalid Math Lab fixture value')
    return member
}

/** @param {unknown} value */
function versionedKey(value) {
    const key = identifier(value)
    if (!versionSuffix.test(key)) throw new TypeError('Math Lab model and rules keys must be versioned')
    return key
}

/** @param {unknown} value */
function positiveCents(value) {
    const cents = safeInteger(value)
    if (cents === 0) throw new TypeError('Math Lab settled stakes must be positive')
    return cents
}

/** @param {unknown} value @param {number} [upper] */
function ratioReference(value, upper = Infinity) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > upper) {
        throw new TypeError('Invalid Math Lab reference ratio')
    }
    return value === 0 ? 0 : value
}

/** @param {Record<string, unknown>} row @param {Cohort} cohort */
function assertCohort(row, cohort) {
    if (row.cohortKey !== cohort.key || row.modelKey !== cohort.modelKey || row.rulesKey !== cohort.rulesKey) {
        throw new TypeError('Math Lab cannot mix cohorts, models, or rules')
    }
}

/** @param {unknown} input @param {Cohort} cohort */
function references(input, cohort) {
    const row = fields(input, [], ['nominalRtp', 'effectiveRtp', 'theoretical'])
    const nominal = Object.hasOwn(row, 'nominalRtp')
        ? Object.freeze({ source: 'declared-nominal', rtp: ratioReference(row.nominalRtp) }) : null
    const effective = Object.hasOwn(row, 'effectiveRtp')
        ? Object.freeze({ source: 'declared-effective', rtp: ratioReference(row.effectiveRtp) }) : null
    if (!Object.hasOwn(row, 'theoretical')) return { nominal, effective, theoretical: null }
    const theory = fields(row.theoretical, ['kind', 'cohortKey', 'modelKey', 'rulesKey', 'expected'])
    if (theory.kind !== 'prespecified-model') throw new TypeError('Invalid Math Lab theoretical source')
    assertCohort(theory, cohort)
    const values = fields(theory.expected, [], metricKeys)
    /** @type {Partial<Record<Metric, number>>} */
    const expected = {}
    for (const key of metricKeys) {
        if (Object.hasOwn(values, key)) {
            expected[key] = ratioReference(values[key], key === 'naturalRate' || key === 'dealerBustRate' ? 1 : Infinity)
        }
    }
    if (!Object.keys(expected).length) throw new TypeError('Math Lab theoretical reference must specify a metric')
    return { nominal, effective, theoretical: Object.freeze({ source: 'prespecified-model', expected: Object.freeze(expected) }) }
}

/** @param {unknown} input */
function fixture(input) {
    const value = fields(input, ['cohort', 'coverage', 'rounds'], ['references'])
    const declaration = fields(value.cohort, cohortKeys)
    if (declaration.kind !== fixtureKind) throw new TypeError('Math Lab accepts only synthetic settled fixtures')
    const coverage = /** @type {Coverage} */ (value.coverage)
    if (!coverageValues.has(coverage)) throw new TypeError('Invalid Math Lab fixture coverage')
    const cohort = Object.freeze({ kind: fixtureKind, key: identifier(declaration.key),
        modelKey: versionedKey(declaration.modelKey), rulesKey: versionedKey(declaration.rulesKey) })
    if (cohort.key === simulationCohort.key) throw new TypeError('Math Lab simulation cohort is reserved')
    return { cohort, coverage, rounds: list(value.rounds, maxRounds), reference: Object.hasOwn(value, 'references')
        ? references(value.references, cohort) : { nominal: null, effective: null, theoretical: null } }
}

/** @template {string} K @param {readonly K[]} keys @returns {Record<K, number>} */
function counts(keys) {
    return /** @type {Record<K, number>} */ (Object.fromEntries(keys.map(key => [key, 0])))
}

/** @returns {Money} */
function money() {
    return { stakeCents: 0, grossCents: 0 }
}

/** @param {Money} to @param {number} stakeCents @param {number} grossCents */
function addMoney(to, stakeCents, grossCents) {
    const stake = to.stakeCents + stakeCents
    const gross = to.grossCents + grossCents
    // Every term is a nonnegative integer: safe partial sums are exact, and an
    // overflowing partial sum cannot be repaired by a later term.
    if (!Number.isSafeInteger(stake) || !Number.isSafeInteger(gross)) throw new RangeError('Unsafe Math Lab cent total')
    to.stakeCents = stake
    to.grossCents = gross
}

/** @param {Money} value */
function totals({ stakeCents, grossCents }) {
    return Object.freeze({ stakeCents, grossCents, netCents: grossCents - stakeCents,
        rtp: stakeCents === 0 ? null : grossCents / stakeCents })
}

/** @param {number} stakeCents @param {number} grossCents @returns {NetOutcome} */
function netOutcome(stakeCents, grossCents) {
    return grossCents > stakeCents ? 'win' : grossCents < stakeCents ? 'loss' : 'push'
}

/** @returns {Accounting} */
function accounting() {
    return { roundCount: 0, totals: money(), netOutcomes: counts(netOutcomes) }
}

/** @param {Accounting} state @param {Money} round */
function addSettlement(state, { stakeCents, grossCents }) {
    state.roundCount++
    addMoney(state.totals, stakeCents, grossCents)
    state.netOutcomes[netOutcome(stakeCents, grossCents)]++
}

/** @returns {Sample} */
function sample() {
    return { totals: money(), units: 0, missingShoeUnits: 0, byShoe: new Map() }
}

/** @param {Sample} sample @param {string|number|null} shoe @param {number} weight @param {number} weightedResult */
function addSample(sample, shoe, weight, weightedResult) {
    addMoney(sample.totals, weight, weightedResult)
    sample.units++
    if (shoe === null) {
        sample.missingShoeUnits++
        return
    }
    let shoeTotals = sample.byShoe.get(shoe)
    if (!shoeTotals) {
        shoeTotals = money()
        sample.byShoe.set(shoe, shoeTotals)
    }
    addMoney(shoeTotals, weight, weightedResult)
}

function sideCounter() {
    return { count: 0, totals: money(), outcomes: counts(netOutcomes) }
}

function analytics() {
    return {
        samples: { rtp: sample(), naturalRate: sample(), dealerBustRate: sample(), sideRtp: sample() },
        roundOutcomes: counts(roundOutcomes), roundNetOutcomes: counts(netOutcomes),
        hands: { count: 0, outcomes: counts(handOutcomes), totals: money() },
        actions: { counts: counts(actions), knownHands: 0, unknownHands: 0 },
        dealer: { scores: /** @type {Record<number, number>} */ ({}), busts: 0, knownRounds: 0, unknownRounds: 0 },
        sideBets: { count: 0, outcomes: counts(netOutcomes), byKind: {
            insurance: sideCounter(), 'perfect-pairs': sideCounter(), '21-plus-3': sideCounter(), other: sideCounter(),
        } },
    }
}

/** @typedef {ReturnType<typeof analytics>} Analytics */

/** @param {Analytics} state @param {string|number|null} shoe @param {HandOutcome} outcome @param {number} stake @param {number} gross */
function addHand(state, shoe, outcome, stake, gross) {
    const { hands, samples } = state
    hands.count++
    hands.outcomes[outcome]++
    addMoney(hands.totals, stake, gross)
    addSample(samples.naturalRate, shoe, stake, outcome === 'natural' ? stake : 0)
}

/** @param {Analytics} state @param {string|number|null} shoe @param {SideKind} kind @param {number} stake @param {number} gross */
function addSideBet(state, shoe, kind, stake, gross) {
    const { sideBets, samples } = state
    const counter = sideBets.byKind[kind]
    const outcome = netOutcome(stake, gross)
    sideBets.count++
    sideBets.outcomes[outcome]++
    counter.count++
    counter.outcomes[outcome]++
    addMoney(counter.totals, stake, gross)
    addSample(samples.sideRtp, shoe, stake, gross)
}

/** @param {Analytics} state @param {string|number|null} shoe @param {RoundOutcome} outcome
 * @param {Money} money @param {number} mainStake @param {number|null} dealerScore */
function addRound(state, shoe, outcome, { stakeCents, grossCents }, mainStake, dealerScore) {
    const { dealer, samples } = state
    state.roundOutcomes[outcome]++
    state.roundNetOutcomes[netOutcome(stakeCents, grossCents)]++
    addSample(samples.rtp, shoe, stakeCents, grossCents)
    if (dealerScore === null) {
        dealer.unknownRounds++
    } else {
        const bust = dealerScore > 21
        dealer.knownRounds++
        dealer.scores[dealerScore] = (dealer.scores[dealerScore] ?? 0) + 1
        if (bust) dealer.busts++
        addSample(samples.dealerBustRate, shoe, mainStake, bust ? mainStake : 0)
    }
}

/** @param {unknown} input */
function terminalScore(input) {
    if (input === null) return null
    const dealer = fields(input, ['score', 'bust'])
    const score = safeInteger(dealer.score)
    if (score < 2 || score > 31 || dealer.bust !== (score > 21)) throw new TypeError('Invalid Math Lab terminal dealer score')
    return score
}

/** @param {ReturnType<typeof fixture>} fixture @param {Analytics|null} state
 * @param {(roundId: string, settlement: Money) => void} [consume] */
function readSettlements({ cohort, rounds }, state, consume) {
    const seen = new Set()
    for (let i = 0; i < rounds.length; i++) {
        const round = fields(item(rounds, i), roundKeys)
        assertCohort(round, cohort)
        const roundId = identifier(round.roundId)
        if (seen.has(roundId)) throw new TypeError('Duplicate Math Lab settlement round')
        seen.add(roundId)
        const shoe = round.shoeId === null ? null : identifier(round.shoeId)
        const dealerScore = terminalScore(round.dealer)
        const hands = list(round.hands, 16, 1)
        const settlement = money()
        /** @type {RoundOutcome|null} */
        let outcome = null
        for (let j = 0; j < hands.length; j++) {
            const hand = fields(item(hands, j), handKeys)
            const result = oneOf(hand.outcome, handOutcomes)
            const stake = positiveCents(hand.stakeCents)
            const gross = safeInteger(hand.grossCents)
            const expected = result === 'natural' || result === 'win' ? 'win' : result === 'push' ? 'push' : 'loss'
            if (netOutcome(stake, gross) !== expected) throw new TypeError('Inconsistent Math Lab hand outcome and amounts')
            addMoney(settlement, stake, gross)
            outcome = outcome === null || outcome === result ? result : 'mixed'
            if (state) addHand(state, shoe, result, stake, gross)
            if (hand.actions === null) {
                if (state) state.actions.unknownHands++
            } else {
                const recorded = list(hand.actions, 64)
                if (state) state.actions.knownHands++
                for (let k = 0; k < recorded.length; k++) {
                    const action = oneOf(item(recorded, k), actions)
                    if (state) state.actions.counts[action]++
                }
            }
        }
        const mainStake = settlement.stakeCents
        const bets = list(round.sideBets, 16)
        for (let j = 0; j < bets.length; j++) {
            const side = fields(item(bets, j), sideKeys)
            const kind = oneOf(side.kind, sideKinds)
            const stake = positiveCents(side.stakeCents)
            const gross = safeInteger(side.grossCents)
            addMoney(settlement, stake, gross)
            if (state) addSideBet(state, shoe, kind, stake, gross)
        }
        if (state && outcome !== null) addRound(state, shoe, outcome, settlement, mainStake, dealerScore)
        consume?.(roundId, settlement)
    }
}

// Fixed before inspecting any fixture; absent hypotheses do not reallocate alpha.
// 3 exceeds the two-sided 98.75% t critical value at >=29 df. The cluster
// sandwich interval is still an approximation, not a coverage guarantee.
const family = Object.freeze({
    method: 'stake-weighted-shoe-cluster-residuals', correction: 'bonferroni',
    metrics: Object.freeze(metricKeys), alpha: 0.05, perMetricAlpha: 0.05 / metricKeys.length,
    criticalValue: 3, minShoes: 30, minEffectiveShoes: 30, minResidualShoesPerSide: 5,
})

/** @typedef {'missing-coverage'|'no-sample'|'missing-shoe-ids'|'too-few-shoes'|
 * 'too-few-effective-shoes'|'degenerate-residuals'|'sparse-residual-support'} EvidenceLimit */
/** @typedef {Readonly<{lower: number, upper: number}>} Interval */

/** @param {Sample} sample @param {Coverage} coverage @param {number} missingCoverageUnits @param {boolean} rate */
function clusterUncertainty(sample, coverage, missingCoverageUnits, rate) {
    const { totals: { stakeCents, grossCents }, units, missingShoeUnits, byShoe } = sample
    const shoeCount = byShoe.size
    let knownShoeWeightCents = 0
    let sumSquaredWeights = 0
    for (const shoe of byShoe.values()) {
        knownShoeWeightCents += shoe.stakeCents
        sumSquaredWeights += shoe.stakeCents ** 2
    }
    const effectiveShoeCount = sumSquaredWeights === 0 ? 0
        : Math.min(shoeCount, knownShoeWeightCents ** 2 / sumSquaredWeights)
    const estimate = stakeCents === 0 ? null : grossCents / stakeCents
    const common = { estimate, unitCount: units, weightCents: stakeCents, missingCoverageUnits, missingShoeUnits,
        shoeCount, knownShoeWeightCents, effectiveShoeCount }
    /** @param {EvidenceLimit} reason */
    const insufficient = reason => Object.freeze({ ...common, status: 'insufficient-evidence', reason,
        interval: null, standardError: null })
    if (coverage !== complete || missingCoverageUnits > 0) return insufficient('missing-coverage')
    if (estimate === null) return insufficient('no-sample')
    if (missingShoeUnits > 0) return insufficient('missing-shoe-ids')
    if (shoeCount < family.minShoes) return insufficient('too-few-shoes')
    if (effectiveShoeCount < family.minEffectiveShoes) return insufficient('too-few-effective-shoes')

    // Ratio estimator r = ΣY/ΣW. Score contribution u_s = Y_s - r W_s;
    // Var(r) ≈ G/(G−1) × Σ u_s²/(ΣW)² over G independent shoes.
    // Cross-multiply exact cents to avoid assigning signs to rounded zeros.
    const weight = BigInt(stakeCents)
    const value = BigInt(grossCents)
    const squaredWeight = stakeCents ** 2
    let sumSquaredResiduals = 0
    let below = 0
    let above = 0
    for (const shoe of byShoe.values()) {
        const residual = BigInt(shoe.grossCents) * weight - BigInt(shoe.stakeCents) * value
        if (residual === 0n) continue
        if (residual < 0n) below++
        else above++
        sumSquaredResiduals += (Number(residual) / squaredWeight) ** 2
    }
    if (sumSquaredResiduals === 0) return insufficient('degenerate-residuals')
    if (below < family.minResidualShoesPerSide || above < family.minResidualShoesPerSide) {
        return insufficient('sparse-residual-support')
    }
    const standardError = Math.sqrt(shoeCount / (shoeCount - 1) * sumSquaredResiduals)
    const width = family.criticalValue * standardError
    const interval = Object.freeze({ lower: Math.max(0, estimate - width),
        upper: rate ? Math.min(1, estimate + width) : estimate + width })
    return Object.freeze({ ...common, status: 'estimated', reason: null, interval, standardError })
}

/** @param {ReturnType<typeof sideCounter>} state */
function sideReport({ count, totals: money, outcomes }) {
    return Object.freeze({ count, totals: totals(money), outcomes: Object.freeze(outcomes) })
}

/** @typedef {{kind: 'synthetic-settled-fixture', coverage: Coverage, reference: ReturnType<typeof fixture>['reference']}
 * | {kind: 'synthetic-simulation', coverage: 'complete-within-cut'}} ReportingMode */

/** @param {Analytics} state @param {Cohort} cohort @param {ReportingMode} mode */
function report(state, cohort, mode) {
    const { samples, dealer, hands, actions, sideBets } = state
    const { coverage } = mode
    const observedFixture = mode.kind === fixtureKind
    const metrics = Object.freeze({
        rtp: clusterUncertainty(samples.rtp, coverage, 0, false),
        naturalRate: clusterUncertainty(samples.naturalRate, coverage, 0, true),
        dealerBustRate: clusterUncertainty(samples.dealerBustRate, coverage, dealer.unknownRounds, true),
        sideRtp: clusterUncertainty(samples.sideRtp, coverage, 0, false),
    })
    const sums = totals(samples.rtp.totals)
    const observed = observedFixture && sums.rtp !== null ? Object.freeze({ source: fixtureKind, rtp: sums.rtp }) : null
    const declared = observedFixture ? mode.reference : null
    const theoretical = observedFixture ? declared?.theoretical ?? null : Object.freeze({ source: 'seeded-monte-carlo',
        estimates: Object.freeze({ rtp: metrics.rtp.estimate, naturalRate: metrics.naturalRate.estimate,
            dealerBustRate: metrics.dealerBustRate.estimate, sideRtp: metrics.sideRtp.estimate }) })
    const bases = { nominal: declared?.nominal ?? null, effective: declared?.effective ?? null, theoretical, observed }
    const investigativeFlags = []
    const expected = declared?.theoretical?.expected
    if (expected) {
        for (const metric of metricKeys) {
            const target = expected[metric]
            const { estimate, interval } = metrics[metric]
            if (target !== undefined && interval && (target < interval.lower || target > interval.upper)) {
                investigativeFlags.push(Object.freeze({ metric, status: 'investigate', expected: target, observed: estimate, interval }))
            }
        }
    }
    const actionCount = Object.values(actions.counts).reduce((sum, count) => sum + count, 0)
    /** @type {Partial<Record<Action, number|null>>} */
    const frequencies = {}
    for (const action of Object.keys(actions.counts)) {
        const key = /** @type {Action} */ (action)
        frequencies[key] = actionCount === 0 ? null : actions.counts[key] / actionCount
    }
    return Object.freeze({
        schemaVersion, cohort, coverage, basis: observedFixture ? observed ? 'observed' : 'unknown' : 'theoretical',
        bases: Object.freeze({ ...bases, unknown: Object.freeze(basisKeys.filter(key => bases[key] === null)) }),
        totals: sums,
        rounds: Object.freeze({ count: samples.rtp.units, outcomes: Object.freeze(state.roundOutcomes),
            netOutcomes: Object.freeze(state.roundNetOutcomes) }),
        hands: Object.freeze({ count: hands.count, outcomes: Object.freeze(hands.outcomes), totals: totals(hands.totals) }),
        actions: Object.freeze({ ...actions, counts: Object.freeze(actions.counts), actionCount, frequencies: Object.freeze(frequencies) }),
        dealer: Object.freeze({ ...dealer, scores: Object.freeze(dealer.scores),
            bustRate: dealer.knownRounds === 0 ? null : dealer.busts / dealer.knownRounds }),
        sideBets: Object.freeze({ count: sideBets.count, totals: totals(samples.sideRtp.totals),
            outcomes: Object.freeze(sideBets.outcomes), byKind: Object.freeze({
                insurance: sideReport(sideBets.byKind.insurance), 'perfect-pairs': sideReport(sideBets.byKind['perfect-pairs']),
                '21-plus-3': sideReport(sideBets.byKind['21-plus-3']), other: sideReport(sideBets.byKind.other),
            }) }),
        uncertainty: Object.freeze({ family, metrics }), investigativeFlags: Object.freeze(investigativeFlags),
    })
}

/**
 * Describes retained synthetic settled rows for exactly one explicitly bound
 * model/rules cohort. Stakes and gross (including ordinary pushes) are positive
 * and nonnegative integer practice GC cents respectively. Round outcome is
 * the common main-hand result or `mixed`; net outcome includes side bets.
 * Unknown dealer/action facts are null, not zero. Side-bet [] means no bets.
 * Action frequencies are shares of recorded action occurrences, not player
 * decision probabilities. No individual round or shoe alias is emitted.
 *
 * Benchmark definitions: RTP uses the identical sum of settled main and side
 * stakes and returns; naturalRate is the stake share of main `natural`
 * outcomes (not all initial two-card 21s); dealerBustRate weights known
 * terminal busts by main stakes, and sideRtp uses only eligible side stakes.
 * Incomplete coverage suppresses fit claims, not retained-row descriptions.
 * Prespecified theoretical expectations must use these same estimands; named
 * nominal/effective values carry no inferential force. Alerts are investigative
 * only and depend on independent shoes, not proof of fairness or unfairness.
 * @param {unknown} input
 */
export function analyzeBlackjackMath(input) {
    const data = fixture(input)
    const state = analytics()
    readSettlements(data, state)
    return report(state, data.cohort, { kind: fixtureKind, coverage: data.coverage, reference: data.reference })
}

/**
 * Bounded, seeded Monte Carlo for a fresh single deck each round. One player
 * hits through 16 and stands on every 17+, including soft 17; the dealer also
 * stands on all 17s and plays out for terminal-score statistics even when the
 * result is already fixed. Opening two-card 21s outrank later 21s, tie one
 * another, and otherwise return 5/2 of stake. Ordinary wins return 2x, ties
 * return stake. No splits, doubles, surrender, insurance, or other side bets.
 * Uses the local educational FNV-1a/Mulberry32 helper and partial Fisher–Yates;
 * not a live RNG, game emulation, fitted theory, or claim of production RTP.
 * Seed is an explicit uint32; max 10,000 rounds, with positive even-cent stake
 * (default 100) so the 3:2 profit is exact. Only aggregates leave this function.
 * @param {unknown} input
 */
export function simulateBlackjackMath(input) {
    const value = fields(input, ['seed', 'rounds'], ['stakeCents'])
    const seed = safeInteger(value.seed)
    const roundCount = safeInteger(value.rounds)
    const stake = Object.hasOwn(value, 'stakeCents') ? positiveCents(value.stakeCents) : 100
    if (seed > 0xffffffff || roundCount < 1 || roundCount > maxRounds || stake % 2 !== 0) {
        throw new RangeError('Math Lab simulation requires uint32 seed, bounded rounds and even cent stake')
    }
    if (BigInt(stake) * BigInt(roundCount) * 5n / 2n > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new RangeError('Unsafe Math Lab simulation cent total')
    }
    const state = analytics()
    const random = createSeededRandom(String(seed))
    const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map(rank => ({ rank }))
    const deck = Array.from({ length: 52 }, (_, i) => ranks[i % ranks.length])
    /** @type {{rank: string}[]} */
    const player = []
    /** @type {{rank: string}[]} */
    const dealer = []
    let next = 0
    const draw = () => {
        const index = next + Math.floor(random() * (deck.length - next))
        const card = deck[index]
        deck[index] = deck[next]
        deck[next++] = card
        return card
    }
    for (let i = 0; i < roundCount; i++) {
        // A new uniform sample from the full deck does not require resetting
        // its permutation: no card remains removed at the next round boundary.
        next = 0
        player.length = dealer.length = 2
        player[0] = draw(); dealer[0] = draw(); player[1] = draw(); dealer[1] = draw()
        let playerScore = scoreBlackjackHand(player)
        let dealerScore = scoreBlackjackHand(dealer)
        const playerNatural = playerScore === 21
        const dealerNatural = dealerScore === 21
        state.actions.knownHands++
        state.actions.counts.deal++
        if (!playerNatural && !dealerNatural) {
            while (playerScore < 17) {
                state.actions.counts.hit++
                player.push(draw())
                playerScore = scoreBlackjackHand(player)
            }
            if (playerScore <= 21) state.actions.counts.stand++
        }
        while (dealerScore < 17) {
            dealer.push(draw())
            dealerScore = scoreBlackjackHand(dealer)
        }
        /** @type {HandOutcome} */
        let outcome
        if (dealerNatural) outcome = playerNatural ? 'push' : 'loss'
        else if (playerNatural) outcome = 'natural'
        else if (playerScore > 21) outcome = 'bust'
        else if (dealerScore > 21 || playerScore > dealerScore) outcome = 'win'
        else outcome = playerScore === dealerScore ? 'push' : 'loss'
        const gross = outcome === 'natural' ? stake * 2.5 : outcome === 'win' ? stake * 2 : outcome === 'push' ? stake : 0
        // Each fresh whole-deck round is one independent synthetic cluster.
        addHand(state, i, outcome, stake, gross)
        addRound(state, i, outcome, { stakeCents: stake, grossCents: gross }, stake, dealerScore)
    }
    return report(state, simulationCohort, { kind: 'synthetic-simulation', coverage: complete })
}

/**
 * Compares two independently supplied, synthetic representations of the same
 * settled round IDs. Legacy rows must include the all-in accepted stake and
 * signed net of the round (main plus side bets), not separate hand records,
 * a mixed session history, or wallet events. The pure legacy
 * `buildSessionInsights` is injected, so there is no Observatory runtime
 * dependency on the application's history path.
 *
 * All match checks and Math Lab totals use exact integer cents. Only the
 * legacy adapter converts cents to GC (÷100); its published money and RTP
 * figures use two decimal places with the existing round2 convention. RTP
 * is compared after that same rounding, rather than rounding underlying
 * stakes or returns or treating binary floating-point drift as exact cents.
 * The match concerns only the supplied settled rows, not source coverage.
 * No legacy output is produced for unmatched ID sets. Offsetting amount
 * discrepancies still fail even if legacy aggregates look identical.
 * @param {unknown} input @param {unknown} sessionEntries @param {SessionInsightsOracle} buildSessionInsights
 */
export function reconcileMathWithSessionInsights(input, sessionEntries, buildSessionInsights) {
    const data = fixture(input)
    if (typeof buildSessionInsights !== 'function') throw new TypeError('Math Lab requires the pure session-insights oracle')
    const rows = list(sessionEntries, maxRounds)
    /** @type {Map<string, {stakeCents:number, netCents:number}>} */
    const byRound = new Map()
    const legacyEntries = []
    for (let i = 0; i < rows.length; i++) {
        const row = fields(item(rows, i), ['roundId', 'stakeCents', 'netCents'])
        const roundId = identifier(row.roundId)
        const stakeCents = positiveCents(row.stakeCents)
        const netCents = safeInteger(row.netCents, true)
        if (netCents < -stakeCents || !Number.isSafeInteger(stakeCents + netCents)) {
            throw new TypeError('Invalid Math Lab legacy gross')
        }
        if (byRound.has(roundId)) throw new TypeError('Duplicate Math Lab legacy settlement round')
        byRound.set(roundId, { stakeCents, netCents })
        legacyEntries.push({ gameId: 'blackjack', betAmount: stakeCents / 100, profit: netCents / 100 })
    }
    const independent = accounting()
    let missingLegacyRounds = 0
    let amountMismatchRounds = 0
    readSettlements(data, null, (roundId, settlement) => {
        addSettlement(independent, settlement)
        const row = byRound.get(roundId)
        if (!row) {
            missingLegacyRounds++
            return
        }
        byRound.delete(roundId)
        if (row.stakeCents !== settlement.stakeCents || row.netCents !== settlement.grossCents - settlement.stakeCents) {
            amountMismatchRounds++
        }
    })
    const math = Object.freeze({ count: independent.roundCount, ...totals(independent.totals),
        netOutcomes: Object.freeze(independent.netOutcomes) })
    const matching = { matchedRounds: math.count - missingLegacyRounds, missingLegacyRounds,
        extraLegacyRounds: byRound.size, amountMismatchRounds }
    const context = { schemaVersion, cohort: data.cohort, coverage: data.coverage, math }
    if (missingLegacyRounds || byRound.size) return Object.freeze({ ...context, status: 'unmatched', legacy: null,
        comparisons: Object.freeze({ ...matching, aggregates: null }) })
    const { count, wins, losses, pushes, wagered, returned, profit, realizedRtp, houseTake } = buildSessionInsights(legacyEntries)
    const legacy = Object.freeze({ count, wins, losses, pushes, wagered, returned, profit, realizedRtp, houseTake })
    const aggregates = Object.freeze({
        count: count === math.count, wins: wins === math.netOutcomes.win, losses: losses === math.netOutcomes.loss,
        pushes: pushes === math.netOutcomes.push,
        wagered: wagered === math.stakeCents / 100, returned: returned === math.grossCents / 100,
        profit: profit === math.netCents / 100, houseTake: houseTake === -math.netCents / 100,
        realizedRtp: realizedRtp === (math.rtp === null ? null : round2(math.rtp)),
    })
    const status = amountMismatchRounds === 0 && Object.values(aggregates).every(Boolean) ? 'matched' : 'mismatch'
    return Object.freeze({ ...context, status, legacy, comparisons: Object.freeze({ ...matching, aggregates }) })
}
