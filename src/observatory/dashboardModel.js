// @ts-check
import { exactKeys, identifier, record, safeInteger } from './eventTaxonomy.js'
import { reconcilePracticeCredits } from './reconciliation.js'

/** @typedef {Parameters<typeof reconcilePracticeCredits>[0]['cut']} Cut */
/** @typedef {import('./schema.js').AuthorityEvent} AuthorityEvent */
/** @typedef {import('./schema.js').Coverage} Coverage */
/** @typedef {ReturnType<typeof reconcilePracticeCredits>} Reconciliation */
/** @typedef {Omit<Parameters<typeof reconcilePracticeCredits>[0], 'cut'> & {openingRecordId?: string, closingRecordId?: string}} ReconciliationOptions */
/** @typedef {Readonly<{sessionId?: string, game?: string, mode?: string, model?: string}>} Dimensions */
/** @typedef {Readonly<Dimensions & {roundId: string, open?: boolean, eligible?: boolean}>} RoundFacts */
/** @typedef {Readonly<Dimensions & {fromMs?: number, toMs?: number}>} Filters */
/** @typedef {Readonly<{offset?: number, limit?: number}>} Page */
/** @typedef {Readonly<{eventId: string, timestampMs: number}>} Freshness */
/** @typedef {ReturnType<typeof import('./incidentConsole.js').classifyIntegrityIncidents>[number]} ClassifierIncident */
/** @typedef {Readonly<Pick<ClassifierIncident, 'incidentId'|'code'|'severity'|'state'> & Partial<Pick<ClassifierIncident, 'epoch'|'evidence'>>>} Incident */
/** @typedef {'ready'|'loading'|'error'|'stale'|'partial'} Availability */
/** @typedef {Availability|'empty'} State */
/** @typedef {true|false|null} Membership */

const complete = 'complete-within-cut'
const dimensionKeys = /** @type {const} */ (['sessionId', 'game', 'mode', 'model'])
const filterKeys = [...dimensionKeys, 'fromMs', 'toMs']
const factKeys = /** @type {const} */ ([...dimensionKeys, 'open', 'eligible'])
const reconciliationKeys = ['openingCents', 'closingCents', 'coverage', 'commandEffects', 'openingRecordId', 'closingRecordId']
const availabilityValues = new Set(['ready', 'loading', 'error', 'stale', 'partial'])
const units = 'practice GC cents'
const dateBasis = 'Date bounds use synthetic authority timestamps (start inclusive, end exclusive).'
const walletScope = 'Wallet-only records have no proven session, game, mode or model attribution.'

/** @param {string} a @param {string} b */
const compareId = (a, b) => a < b ? -1 : a > b ? 1 : 0

/** @param {unknown} input @param {string[]} required @param {readonly string[]} optional */
function fields(input, required, optional) {
    const row = record(input)
    exactKeys(row, [...required, ...optional.filter(key => Object.hasOwn(row, key))])
    return row
}

/** @param {unknown} input */
function readFilters(input) {
    const row = fields(input, [], filterKeys)
    for (const key of dimensionKeys) if (row[key] !== undefined) identifier(row[key])
    return /** @type {Filters} */ (row)
}

/** @param {unknown} value */
function optionalFlag(value) {
    if (typeof value === 'boolean') return value
    if (value !== undefined) throw new TypeError('Invalid Dashboard round fact')
    return undefined
}

/** @param {readonly RoundFacts[]} facts @param {Cut['rounds']} rounds */
function indexRoundFacts(facts, rounds) {
    /** @type {Map<string, RoundFacts>} */
    const links = new Map()
    if (facts.length === 0) return links
    const byRound = new Map(rounds.map(round => [round.roundId, round]))
    for (const fact of facts) {
        const row = fields(fact, ['roundId'], factKeys)
        const id = identifier(row.roundId)
        const round = byRound.get(id)
        if (!round) throw new TypeError('Dashboard round facts require a retained authority round')
        const { sessionId, game, mode, model } = row
        const open = optionalFlag(row.open)
        const eligible = optionalFlag(row.eligible)
        if (open === true && (round.accepted === null || round.settled !== null)) {
            throw new TypeError('Dashboard open proof requires a retained acceptance without a terminal')
        }
        const linked = { roundId: id, open, eligible, sessionId: sessionId === undefined ? undefined : identifier(sessionId),
            game: game === undefined ? undefined : identifier(game), mode: mode === undefined ? undefined : identifier(mode),
            model: model === undefined ? undefined : identifier(model) }
        const previous = links.get(id)
        if (previous && factKeys.some(key => previous[key] !== linked[key])) throw new TypeError('Conflicting Dashboard round facts')
        links.set(id, linked)
    }
    return links
}

/** @param {AuthorityEvent|null} event */
function eventTime(event) {
    const clock = event?.clockProvenance
    return clock?.kind === 'synthetic' ? clock.timestampMs : null
}

/** @param {Cut['rounds'][number]} round @param {RoundFacts|undefined} facts */
function projectRound({ roundId, accepted, settled }, facts) {
    const acceptedFact = accepted?.payload
    const terminalFact = settled?.payload
    const acceptedStakeCents = acceptedFact?.kind === 'committed' && acceptedFact.milestone === 'accepted-start' ? acceptedFact.stakeCents : null
    const terminal = terminalFact?.kind === 'committed' && terminalFact.milestone === 'settled-result' ? terminalFact : null
    const settledStakeCents = terminal?.stakeCents ?? null
    const grossCents = terminal?.grossCents ?? null
    const eligible = settled ? facts?.eligible !== false : facts?.eligible ?? null
    const netCents = eligible === true && settled?.coverage === complete && settledStakeCents !== null && grossCents !== null
        ? grossCents - settledStakeCents : null
    const status = settled ? eligible ? 'settled' : 'void' : facts?.open === true ? 'open' : facts?.open === false ? 'closed' : 'unknown'
    const acceptedRecordId = accepted?.eventId ?? null
    const settledRecordId = settled?.eventId ?? null
    const recordIds = acceptedRecordId === null ? settledRecordId === null ? [] : [settledRecordId]
        : settledRecordId === null ? [acceptedRecordId] : [acceptedRecordId, settledRecordId]
    return {
        roundId, status, eligible, acceptedRecordId, settledRecordId, recordIds, acceptedStakeCents, settledStakeCents, grossCents, netCents,
        timestampMs: eventTime(settled ?? accepted), acceptedTimestampMs: eventTime(accepted), settledTimestampMs: eventTime(settled),
        acceptedCoverage: accepted?.coverage ?? null, settledCoverage: settled?.coverage ?? null,
        sessionId: facts?.sessionId ?? null, game: facts?.game ?? null, mode: facts?.mode ?? null, model: facts?.model ?? null,
    }
}

/** @typedef {ReturnType<typeof projectRound>} Round */
/** @typedef {{row: Round, accepted: AuthorityEvent|null, settled: AuthorityEvent|null}} LinkedRound */

/** @param {AuthorityEvent|null} a @param {AuthorityEvent|null} b */
function compareEvents(a, b) {
    return (a?.sequence ?? -1) - (b?.sequence ?? -1) || compareId(a?.eventId ?? '', b?.eventId ?? '')
}

/** @param {Round} round @param {Filters} filters @returns {Membership} */
function matchRound(round, filters) {
    let known = true
    for (const key of dimensionKeys) {
        if (filters[key] === undefined) continue
        if (round[key] === null) known = false
        else if (round[key] !== filters[key]) return false
    }
    return known ? true : null
}

/** @param {Filters} filters */
const emptyPeriod = ({ fromMs, toMs }) => fromMs !== undefined && fromMs === toMs

/** @param {Membership} dimensions @param {number|null} timestamp @param {Filters} filters @returns {Membership} */
function matchTime(dimensions, timestamp, filters) {
    if (dimensions === false || emptyPeriod(filters)) return false
    const { fromMs, toMs } = filters
    if (fromMs === undefined && toMs === undefined) return dimensions
    if (timestamp === null) return null
    if ((fromMs !== undefined && timestamp < fromMs) || (toMs !== undefined && timestamp >= toMs)) return false
    return dimensions
}

/** @param {bigint} value */
function representable(value) {
    const number = Number(value)
    return Number.isSafeInteger(number) ? number : null
}

/** @param {Iterable<string>} values */
const sortedIds = values => [...new Set(values)].sort(compareId)

/** @template Value @param {string} label @param {Value} value @param {readonly string[]} recordIds @param {string} detail */
function card(label, value, recordIds, detail) {
    const text = `${label}: ${value ?? 'not known'}. ${detail}`
    return { label, value, recordIds, text, table: { caption: text, columns: ['Metric', 'Value', 'Evidence', 'Basis'],
        rows: [{ label, value, recordIds, detail }] } }
}

/** @typedef {{label: string, timestampMs: number|null, value: number|null, recordIds: readonly string[]}} Point */

/** @param {string} label @param {Point[]} rows @param {string} detail @param {boolean} known
 * @param {{unit?: string, showLine?: boolean}} [options] */
function series(label, rows, detail, known, { unit = units, showLine } = {}) {
    const coverage = known ? (rows.length === 0 ? 'No matching records.' : '')
        : rows.length === 0 ? 'No values can be shown; coverage or attribution is unavailable.'
            : 'Coverage or attribution is incomplete; retained values are not a complete series.'
    const text = `${label} (${unit}). ${detail} ${coverage}` + (rows.length === 0 ? '' : ' A blank value is not zero.')
    const dataset = { label, data: rows.map(row => row.value), spanGaps: false, ...(showLine === undefined ? {} : { showLine }) }
    return { label, available: known, text, data: { labels: rows.map(row => row.label), datasets: [dataset] },
        table: { caption: text, columns: ['Record or boundary', 'Synthetic timestamp (ms)', 'Value', 'Evidence'], rows } }
}

/** @param {AuthorityEvent} event @param {number|null} value */
function point(event, value) {
    return { label: event.eventId, timestampMs: eventTime(event), value: value === 0 ? 0 : value, recordIds: [event.eventId] }
}

/** @param {LinkedRound[]} rounds @param {boolean} populationKnown */
function summarizeRounds(rounds, populationKnown) {
    const acceptedIds = []
    const settledIds = []
    const openIds = []
    const unknownOpenIds = []
    const eligibleIds = []
    let acceptedKnown = populationKnown
    let settledKnown = populationKnown
    let openKnown = populationKnown
    let terminalCoverageKnown = true
    let missingStake = false
    let missingGross = false
    let grossSum = 0n
    let stakeSum = 0n
    let matchedGross = 0n
    let matchedStake = 0n
    const matchedIds = []
    for (const { row, accepted, settled } of rounds) {
        if (accepted !== null) {
            acceptedIds.push(accepted.eventId)
            if (accepted.coverage !== complete) acceptedKnown = false
        }
        if (accepted !== null && (row.status === 'open' || row.status === 'unknown')) {
            if (row.status === 'open' && accepted.coverage === complete) openIds.push(accepted.eventId)
            else {
                unknownOpenIds.push(accepted.eventId)
                openKnown = false
            }
        }
        if (settled === null) continue
        settledIds.push(settled.eventId)
        if (settled.coverage !== complete) settledKnown = false
        if (!row.eligible) continue
        eligibleIds.push(settled.eventId)
        const { settledStakeCents, grossCents } = row
        if (settled.coverage !== complete) terminalCoverageKnown = false
        if (settledStakeCents === null) missingStake = true
        else stakeSum += BigInt(settledStakeCents)
        if (grossCents === null) missingGross = true
        else grossSum += BigInt(grossCents)
        if (settled.coverage === complete && settledStakeCents !== null && grossCents !== null) {
            matchedGross += BigInt(grossCents)
            matchedStake += BigInt(settledStakeCents)
            matchedIds.push(settled.eventId)
        }
    }

    const cohortKnown = populationKnown && terminalCoverageKnown
    const numeratorCents = cohortKnown && !missingGross ? representable(grossSum) : null
    const denominatorCents = cohortKnown && !missingStake ? representable(stakeSum) : null
    const netCents = numeratorCents !== null && denominatorCents !== null ? numeratorCents - denominatorCents : null
    const reasons = []
    if (!populationKnown) reasons.push('incomplete-authority-coverage')
    if (!terminalCoverageKnown) reasons.push('incomplete-terminal-coverage')
    if (missingStake) reasons.push('missing-settled-stake')
    if (missingGross) reasons.push('missing-settled-gross')
    if (cohortKnown && eligibleIds.length === 0) reasons.push('no-eligible-settlements')
    else if (denominatorCents === 0) reasons.push('zero-settled-stake')
    const matchedBasisKnown = matchedIds.length > 0 || (cohortKnown && eligibleIds.length === 0)
    const knownNumeratorCents = matchedBasisKnown ? representable(matchedGross) : null
    const knownDenominatorCents = matchedBasisKnown ? representable(matchedStake) : null
    if ((cohortKnown && ((!missingGross && numeratorCents === null) || (!missingStake && denominatorCents === null))) ||
        (matchedBasisKnown && (knownNumeratorCents === null || knownDenominatorCents === null))) reasons.push('arithmetic-range')
    return {
        acceptedIds, settledIds, openIds, unknownOpenIds, eligibleIds, acceptedKnown, settledKnown, openKnown, netCents,
        basis: { numeratorCents, denominatorCents, knownNumeratorCents, knownDenominatorCents, knownRoundCount: matchedIds.length,
            knownRecordIds: matchedIds, eligibleRoundCount: cohortKnown ? eligibleIds.length : null, reasons },
    }
}

/** @param {ReturnType<typeof summarizeRounds>} summary @param {Coverage} coverage */
function roundCards(summary, coverage) {
    const { acceptedIds, settledIds, openIds, unknownOpenIds, eligibleIds, acceptedKnown, settledKnown, openKnown, netCents } = summary
    const basis = { coverage, ...summary.basis }
    const { numeratorCents, denominatorCents, knownNumeratorCents, knownDenominatorCents, knownRoundCount, reasons } = basis
    const rtp = numeratorCents !== null && denominatorCents !== null && denominatorCents > 0 ? numeratorCents / denominatorCents : null
    const cohort = 'Eligible committed settlements only; open stakes, known voids and wallet-only effects are excluded.'
    const withheld = reasons.filter(reason => reason !== 'no-eligible-settlements' && reason !== 'zero-settled-stake').join(', ')
    const evidence = reasons.length === 0 ? 'The matched eligible cohort is complete.' : `Coverage or denominator limits: ${reasons.join(', ')}.`
    const rtpDetail = `Stake-weighted (gross ÷ stake). Source coverage: ${coverage}. Full numerator: ${numeratorCents ?? 'unknown'}; ` +
        `denominator: ${denominatorCents ?? 'unknown'} (${units}). ` +
        `Retained matched basis: ${knownRoundCount} rounds, numerator ${knownNumeratorCents ?? 'unknown'}, denominator ${knownDenominatorCents ?? 'unknown'}. ${evidence}`
    return {
        accepted: card('Accepted rounds', acceptedKnown ? acceptedIds.length : null, acceptedIds,
            `Unique retained acceptance records. ${acceptedKnown ? '' : `Incomplete acceptance coverage; ${acceptedIds.length} retained.`}`),
        settled: card('Settled rounds', settledKnown ? settledIds.length : null, settledIds,
            `Unique retained terminal records, including classified voids. ${settledKnown ? '' : `Incomplete settlement coverage; ${settledIds.length} retained.`}`),
        open: { ...card('Open rounds', openKnown ? openIds.length : null, openIds,
            `At the cut revision among cut acceptances. ${openIds.length} proven open with complete acceptance records; ` +
            `${unknownOpenIds.length} retained acceptances have unknown closure or incomplete evidence. No amount due is implied.`),
            knownCount: openIds.length, unknownRecordIds: unknownOpenIds },
        net: card('Settled net', netCents, eligibleIds, `${units}. Gross minus settled stake. ${cohort}${netCents === null ? ` Unavailable: ${withheld}.` : ''}`),
        gross: card('Settled gross returned', numeratorCents, eligibleIds,
            `${units}, including returned stake. ${cohort}${numeratorCents === null ? ` Unavailable: ${withheld}.` : ''}`),
        rtp: { ...card('Observed RTP (ratio)', rtp, eligibleIds, rtpDetail), basis },
    }
}

/** @param {Cut} cut @param {ReconciliationOptions} options @param {Availability} availability @param {readonly string[]|undefined} resetEventIds */
function walletEvidence(cut, options, availability, resetEventIds) {
    const input = /** @type {ReconciliationOptions} */ (fields(options, [], reconciliationKeys))
    const { openingCents = null, closingCents = null, commandEffects = [] } = input
    const walletCoverage = input.coverage ?? 'unknown'
    const coverage = availability === 'partial' && walletCoverage === complete ? 'partial' : walletCoverage
    const openingRecordId = input.openingRecordId === undefined ? null : identifier(input.openingRecordId)
    const closingRecordId = input.closingRecordId === undefined ? null : identifier(input.closingRecordId)
    /** @type {Reconciliation|null} */
    let result = null
    try {
        result = reconcilePracticeCredits({ cut, openingCents, closingCents, coverage: walletCoverage, commandEffects })
    } catch (error) {
        // The reconciler's range errors represent an unreportable total, not a missing observation.
        if (!(error instanceof RangeError)) throw error
    }
    const effects = new Map(commandEffects.map(effect => [effect.eventId, effect]))
    /** @type {Set<string>|null} */
    const resets = resetEventIds === undefined ? null : new Set()
    if (resets !== null && resetEventIds !== undefined) {
        for (const value of resetEventIds) {
            const id = identifier(value)
            if (effects.get(id)?.kind !== 'adjustment') throw new TypeError('Dashboard resets require committed adjustment effects')
            resets.add(id)
        }
    }
    const openingEvidence = openingCents === null || openingRecordId === null ? [] : [openingRecordId]
    const closingEvidence = closingCents === null || closingRecordId === null ? [] : [closingRecordId]
    const contributing = new Set(openingEvidence)
    /** @type {{event: AuthorityEvent, effect: (typeof commandEffects)[number]|undefined}[]} */
    const commands = []
    let ambiguousCompletion = false
    let stale = coverage === 'stale'
    for (const event of cut.streams.authority) {
        const { payload } = event
        if (payload.kind === 'unknown') ambiguousCompletion = true
        if (event.coverage === 'stale') stale = true
        if (payload.kind === 'unknown' || (payload.kind === 'committed' && payload.milestone !== 'stage')) contributing.add(event.eventId)
        if (payload.kind === 'committed' && payload.milestone === 'command-final') commands.push({ event, effect: effects.get(event.eventId) })
    }
    for (const id of closingEvidence) contributing.add(id)
    return { result, coverage, commands, resets, ambiguousCompletion, stale,
        openingCents: openingCents === 0 ? 0 : openingCents, closingCents: closingCents === 0 ? 0 : closingCents,
        openingEvidence, closingEvidence, recordIds: [...contributing] }
}

/** @typedef {ReturnType<typeof walletEvidence>} Wallet */

/** @param {Wallet} wallet */
function walletCards({ result, openingCents, closingCents, closingEvidence, recordIds }) {
    const status = result?.status ?? 'incomplete'
    return {
        balance: card('Practice-credit balance', closingCents, closingEvidence,
            `${units}. Independently observed cut closing; an expected closing is not an observed balance.`),
        reconciliation: card('Practice-credit reconciliation', status, recordIds, result === null
            ? `A wallet reconciliation total exceeds the exact integer range; independently observed balances remain separate.`
            : `Coverage: ${result.coverage}. Opening: ${openingCents ?? 'unknown'}; observed closing: ${closingCents ?? 'unknown'}; ` +
                `expected closing: ${result.expectedClosingCents ?? 'unknown'}; residual: ${result.residualCents ?? 'unknown'} (${units}).` +
                (result.legacyStatus === null ? '' : ' Legacy observations are not joined or used as wallet effects.')),
    }
}

/** @param {Point[]} points @param {boolean} completeHistory */
function drawdown(points, completeHistory) {
    let cumulative = 0n
    let peak = 0n
    let maximum = 0n
    let exact = completeHistory && points.length > 0
    const rows = points.map(row => {
        let value = null
        if (completeHistory && row.value !== null) {
            cumulative += BigInt(row.value)
            if (cumulative > peak) peak = cumulative
            const depth = peak - cumulative
            if (depth > maximum) maximum = depth
            value = representable(depth)
            if (value === null) exact = false
        }
        return { ...row, value }
    })
    const detail = 'Practice-credit drawdown from the running peak of cumulative eligible settled net, starting at zero for this selection, in terminal durable order. ' +
        'It is not wallet drawdown or an estimate of future results. ' + (exact ? `Maximum drawdown: ${maximum} ${units}.`
            : !completeHistory ? 'The settlement history or filter membership is incomplete; no curve is inferred.'
                : points.length === 0 ? 'There are no eligible settlements in the selection.' : 'The drawdown exceeds the exact integer range.')
    return { ...series('Settled net drawdown', rows, detail, exact), basis: {
        kind: 'cumulative-settled-net', openingNetCents: 0, maxDrawdownCents: exact ? representable(maximum) : null,
        recordIds: points.flatMap(row => row.recordIds),
    } }
}

/** @param {Membership} membership @param {AuthorityEvent} event @param {number|null} amount @param {Point[]} points */
function addSelectedPoint(membership, event, amount, points) {
    if (membership === false) return true
    if (membership === null) return false
    const value = event.coverage === complete ? amount : null
    points.push(point(event, value))
    return value !== null
}

/** @param {LinkedRound[]} rounds @param {Filters} filters @param {boolean} populationKnown @param {number} cutRevision */
function gameActivity(rounds, filters, populationKnown, cutRevision) {
    /** @type {{event: AuthorityEvent, membership: Membership, value: number|null}[]} */
    const terminals = []
    /** @type {{event: AuthorityEvent, membership: Membership, value: number|null}[]} */
    const acceptances = []
    const acceptedStakes = /** @type {Point[]} */ ([])
    const grossReturns = /** @type {Point[]} */ ([])
    const net = /** @type {Point[]} */ ([])
    const matches = /** @type {LinkedRound[]} */ ([])
    const knownOpenIds = /** @type {string[]} */ ([])
    const unknownOpenIds = /** @type {string[]} */ ([])
    const selectionKnown = populationKnown || emptyPeriod(filters)
    let acceptedKnown = selectionKnown
    let grossKnown = selectionKnown
    let netKnown = selectionKnown
    let listKnown = selectionKnown
    let unknownMembershipCount = 0
    for (const linked of rounds) {
        const { row, accepted, settled } = linked
        const dimensions = matchRound(row, filters)
        const selected = matchTime(dimensions, row.timestampMs, filters)
        if (selected === null) {
            unknownMembershipCount++
            listKnown = false
        } else if (selected) {
            matches.push(linked)
            if ((settled ?? accepted)?.coverage !== complete) listKnown = false
        }
        if (accepted !== null) {
            const acceptedInPeriod = matchTime(dimensions, row.acceptedTimestampMs, filters)
            if (acceptedInPeriod !== false) acceptances.push({ event: accepted, membership: acceptedInPeriod, value: row.acceptedStakeCents })
            if (acceptedInPeriod !== false && (row.status === 'open' || row.status === 'unknown')) {
                if (acceptedInPeriod === true && row.status === 'open' && accepted.coverage === complete) knownOpenIds.push(accepted.eventId)
                else unknownOpenIds.push(accepted.eventId)
            }
        }
        if (settled !== null && row.eligible && selected !== false) terminals.push({ event: settled, membership: selected, value: row.netCents })
    }
    // A round's first retained milestone does not establish either flow's order.
    acceptances.sort((a, b) => compareEvents(a.event, b.event))
    for (const { event, membership, value } of acceptances) {
        const known = addSelectedPoint(membership, event, value, acceptedStakes)
        acceptedKnown = acceptedKnown && known
    }
    terminals.sort((a, b) => compareEvents(a.event, b.event))
    for (const { event, membership, value } of terminals) {
        const terminal = event.payload
        const gross = terminal.kind === 'committed' && terminal.milestone === 'settled-result' ? terminal.grossCents : null
        const grossPointKnown = addSelectedPoint(membership, event, gross, grossReturns)
        const netPointKnown = addSelectedPoint(membership, event, value, net)
        grossKnown = grossKnown && grossPointKnown
        netKnown = netKnown && netPointKnown
    }
    const openKnown = selectionKnown && unknownOpenIds.length === 0
    const openCount = openKnown ? knownOpenIds.length : null
    const periodDetail = `${dateBasis} Events are ordered by durable sequence and then event ID; filter membership without evidence is not counted.`
    const settlementScope = `Eligible committed terminals only, dated at settlement. ${periodDetail}`
    const unknownOpenDetail = unknownOpenIds.length === 0 ? '' : ` ${unknownOpenIds.length} retained acceptances have unknown open status or filter membership.`
    return {
        listKnown, unknownMembershipCount, matches, partial: !listKnown || !acceptedKnown || !grossKnown || !netKnown || !openKnown,
        series: {
            net: series('Settled net', net, `Gross minus settled stake. No open stakes or wallet effects. ${settlementScope}`, netKnown),
            acceptedStakes: series('Accepted stakes', acceptedStakes, `At acceptance, including open stakes. Not credit due. ${periodDetail}`, acceptedKnown),
            grossReturns: series('Settled gross returns', grossReturns, `Includes returned stake. ${settlementScope}`, grossKnown),
            unresolvedObligations: {
                ...series('Unresolved obligations', [{ label: `At cut revision ${cutRevision}`, timestampMs: null,
                    value: openCount, recordIds: knownOpenIds }],
                'At-cut count of proven open obligations, not historical activity or a credit amount. Date filters select at acceptance, not an earlier snapshot. ' +
                    `${knownOpenIds.length} proven open in the retained selection.${unknownOpenDetail} Amount due is not supplied.`, openKnown, { unit: 'rounds' }),
                basis: { kind: 'proven-open-at-cut', cutRevision, knownOpenCount: knownOpenIds.length, unknownRecordIds: unknownOpenIds, amountDueCents: null },
            },
            drawdown: drawdown(net, netKnown),
        },
    }
}

/** @param {Wallet} wallet @param {Filters} filters */
function walletActivity(wallet, filters) {
    const hasDimensions = dimensionKeys.some(key => filters[key] !== undefined)
    const hasDates = filters.fromMs !== undefined || filters.toMs !== undefined
    const balanceDetail = `${walletScope} Opening and closing are independent cut observations; intervening balances and inferred closing are not plotted.`
    const flowDetail = `Wallet-only effects, never settled net. ${walletScope} ${dateBasis} Events are in durable order.`
    const balance = series('Observed wallet balance', hasDimensions || hasDates ? [] : [
        { label: 'Opening observation', timestampMs: null, value: wallet.openingCents, recordIds: wallet.openingEvidence },
        { label: 'Closing observation', timestampMs: null, value: wallet.closingCents, recordIds: wallet.closingEvidence },
    ], `${balanceDetail}${hasDates ? ' Independent boundaries have no date attribution.' : ''}`,
        !hasDimensions && !hasDates && wallet.openingCents !== null && wallet.closingCents !== null, { showLine: false })
    const grantRows = /** @type {Point[]} */ ([])
    const resetRows = /** @type {Point[]} */ ([])
    const adjustmentRows = /** @type {Point[]} */ ([])
    const reversalRows = /** @type {Point[]} */ ([])
    const noPeriod = emptyPeriod(filters)
    const completeFlows = !hasDimensions && (noPeriod || (wallet.coverage === complete && !wallet.ambiguousCompletion))
    let grantsKnown = completeFlows
    let resetsKnown = completeFlows && (wallet.resets !== null || noPeriod)
    let adjustmentsKnown = completeFlows
    let reversalsKnown = completeFlows
    if (!hasDimensions) {
        for (const { event, effect } of wallet.commands) {
            const selected = matchTime(true, eventTime(event), filters)
            if (!effect && selected !== false) {
                grantsKnown = adjustmentsKnown = reversalsKnown = false
                continue
            }
            if (!effect || effect.kind === 'none') continue
            const { amountCents, kind } = effect
            if (kind === 'grant') {
                const known = addSelectedPoint(selected, event, amountCents, grantRows)
                grantsKnown = grantsKnown && known
            } else if (kind === 'reversal') {
                const known = addSelectedPoint(selected, event, amountCents, reversalRows)
                reversalsKnown = reversalsKnown && known
            } else if (wallet.resets?.has(event.eventId)) {
                const known = addSelectedPoint(selected, event, amountCents, resetRows)
                resetsKnown = resetsKnown && known
            } else {
                const known = addSelectedPoint(selected, event, amountCents, adjustmentRows)
                adjustmentsKnown = adjustmentsKnown && known
            }
        }
    }
    const adjustmentDetail = wallet.resets === null ? ' Adjustment records are not classified as resets or other corrections.'
        : ' Positively identified resets are displayed separately.'
    return {
        partial: !hasDimensions && (!grantsKnown || !adjustmentsKnown || !reversalsKnown || (wallet.resets !== null && !resetsKnown)),
        series: {
            balance,
            grants: series('Wallet grants', grantRows, flowDetail, grantsKnown),
            resets: series('Wallet resets', resetRows, `Positively identified adjustment records only. ${flowDetail}${wallet.resets === null ? ' No reset classification was supplied.' : ''}`, resetsKnown),
            adjustments: series('Wallet adjustments', adjustmentRows, flowDetail + adjustmentDetail, adjustmentsKnown),
            reversals: series('Authorized reversals', reversalRows, flowDetail, reversalsKnown),
        },
    }
}

/** @param {Cut|null} cut @param {Freshness|undefined} freshness @param {boolean} stale */
function freshnessCard(cut, freshness, stale) {
    /** @type {Freshness|null} */
    let known = null
    if (freshness !== undefined) {
        const { eventId, timestampMs } = fields(freshness, ['eventId', 'timestampMs'], [])
        known = { eventId: identifier(eventId), timestampMs: safeInteger(timestampMs) }
    } else if (cut !== null) {
        for (const event of cut.streams.authority) {
            const timestampMs = eventTime(event)
            if (event.epoch !== cut.epoch || timestampMs === null) continue
            if (known === null || timestampMs >= known.timestampMs) known = { eventId: event.eventId, timestampMs }
        }
    }
    const value = known?.timestampMs ?? null
    const detail = (stale ? 'Stale snapshot. ' : '') + (known === null ? 'No known synthetic authority clock.'
        : freshness !== undefined ? 'Explicit synthetic observation timestamp in milliseconds.'
            : 'Latest known same-epoch synthetic authority timestamp in milliseconds; ties follow cut order.')
    return { ...card('Freshness timestamp', value, known === null ? [] : [known.eventId], detail), stale }
}

/** @param {readonly Incident[]|null} incidents @param {string} epoch */
function incidentCard(incidents, epoch) {
    if (incidents === null) return { ...card('Reported integrity incidents', null, [], 'No classifier subset was supplied.'), breakdown: null }
    const breakdown = { active: 0, acknowledged: 0, resolved: 0, warning: 0, high: 0, critical: 0 }
    /** @type {Map<string, {code: Incident['code'], severity: Incident['severity'], state: Incident['state'], recordIds: Set<string>}>} */
    const byId = new Map()
    for (const item of incidents) {
        const { incidentId, code, severity, state } = item
        if (item.epoch != null && item.epoch !== epoch) throw new TypeError('Foreign Dashboard incident')
        const previous = byId.get(incidentId)
        if (previous && (previous.code !== code || previous.severity !== severity || previous.state !== state)) {
            throw new TypeError('Conflicting Dashboard incident')
        }
        const recordIds = previous?.recordIds ?? new Set()
        if (!previous) {
            byId.set(incidentId, { code, severity, state, recordIds })
            breakdown[severity]++
            breakdown[state]++
        }
        for (const fact of item.evidence ?? []) {
            const id = fact.eventId ?? fact.factId
            if (id !== null) recordIds.add(identifier(id))
        }
    }
    const evidence = new Set()
    for (const [incidentId, { recordIds }] of byId) {
        // Canonical classifier identities are not Observatory event aliases.
        if (recordIds.size === 0) evidence.add(incidentId)
        else for (const id of recordIds) evidence.add(id)
    }
    const detail = 'Counts cover the supplied classifier subset only. ' +
        `Active: ${breakdown.active}; acknowledged: ${breakdown.acknowledged}; resolved: ${breakdown.resolved}; ` +
        `warning: ${breakdown.warning}; high: ${breakdown.high}; critical: ${breakdown.critical}. ` +
        'References are fact or event IDs when available, otherwise the classifier incident identity.'
    return { ...card('Reported integrity incidents', byId.size, sortedIds(evidence), detail), breakdown }
}

/** @param {LinkedRound[]|null} matches @param {boolean} known @param {number|null} unknownMembershipCount @param {Required<Page>} page */
function roundPage(matches, known, unknownMembershipCount, { offset, limit }) {
    matches?.sort((a, b) => compareEvents(b.settled ?? b.accepted, a.settled ?? a.accepted))
    const retainedCount = matches?.length ?? null
    const end = retainedCount !== null && offset < retainedCount ? offset + Math.min(limit, retainedCount - offset) : retainedCount
    const items = matches !== null && end !== null ? matches.slice(offset, end).map(({ row }) => row) : []
    const population = retainedCount === null ? 'No round records are available; total count is unknown.'
        : known ? `${retainedCount} matching rounds.` : `${retainedCount} retained matching rounds; total count is unknown.`
    const qualification = unknownMembershipCount ? ` ${unknownMembershipCount} retained rounds have unknown filter membership.` : ''
    const text = `${population}${qualification} Newest durable terminal or acceptance first. ${dateBasis} ` +
        `Displayed: ${items.length}. Amounts are in ${units}; unknown is not zero.`
    return { items, offset, limit, totalCount: known ? retainedCount : null, retainedCount, unknownMembershipCount,
        nextOffset: end !== null && retainedCount !== null && end < retainedCount ? end : null, text, table: { caption: text,
            columns: ['Round', 'Disposition', 'Session', 'Game', 'Mode', 'Model', 'Synthetic timestamp (ms)', 'Accepted stake', 'Settled stake',
                'Reported terminal gross', 'Eligible settled net', 'Acceptance coverage', 'Settlement coverage', 'Evidence'], rows: items } }
}

/** @param {'loading'|'error'|'partial'|'stale'} state @param {Filters} filters @param {Required<Page>} page */
function unavailable(state, filters, page) {
    const detail = state === 'loading' ? 'Waiting for a synthetic cut.' : state === 'error' ? 'The supplied cut could not be read.'
        : state === 'stale' ? 'Stale source; no retained synthetic cut was supplied.' : 'No synthetic cut was supplied.'
    const charts = {
        net: 'Settled net', balance: 'Observed wallet balance', grants: 'Wallet grants', resets: 'Wallet resets',
        acceptedStakes: 'Accepted stakes', grossReturns: 'Settled gross returns', unresolvedObligations: 'Unresolved obligations',
        drawdown: 'Settled net drawdown', adjustments: 'Wallet adjustments', reversals: 'Authorized reversals',
    }
    /** @param {string} label */
    const missing = label => series(label, [], detail, false)
    const rtp = { ...card('Observed RTP (ratio)', null, [], detail), basis: { coverage: 'unknown', numeratorCents: null,
        denominatorCents: null, knownNumeratorCents: null, knownDenominatorCents: null, knownRoundCount: null,
        knownRecordIds: [], eligibleRoundCount: null, reasons: ['no-cut'] } }
    return { state, overview: { cards: {
        accepted: card('Accepted rounds', null, [], detail), settled: card('Settled rounds', null, [], detail),
        open: { ...card('Open rounds', null, [], detail), knownCount: null, unknownRecordIds: [] },
        net: card('Settled net', null, [], detail), gross: card('Settled gross returned', null, [], detail), rtp,
        balance: card('Practice-credit balance', null, [], detail), reconciliation: card('Practice-credit reconciliation', null, [], detail),
        freshness: { ...card('Freshness timestamp', null, [], detail), stale: state === 'stale' },
        incidents: { ...card('Reported integrity incidents', null, [], detail), breakdown: null },
    } }, activity: { state, filters, series: {
        net: missing(charts.net), balance: missing(charts.balance), grants: missing(charts.grants), resets: missing(charts.resets),
        acceptedStakes: missing(charts.acceptedStakes), grossReturns: missing(charts.grossReturns),
        unresolvedObligations: { ...series(charts.unresolvedObligations, [], detail, false, { unit: 'rounds' }), basis: {
            kind: 'proven-open-at-cut', cutRevision: null, knownOpenCount: null, unknownRecordIds: [], amountDueCents: null,
        } },
        drawdown: { ...missing(charts.drawdown), basis: { kind: 'cumulative-settled-net', openingNetCents: 0, maxDrawdownCents: null, recordIds: [] } },
        adjustments: missing(charts.adjustments), reversals: missing(charts.reversals),
    }, rounds: roundPage(null, false, null, page), text: detail }, reconciliation: null }
}

/**
 * Read-only Overview and Personal Activity from a retained synthetic authority cut.
 * Overview is cut-wide. Date attribution is by evidence type, not by an inferred
 * time join. Completeness is an explicit reconciliation coverage claim about the
 * supplied window, not repeated delivery, retained row count or wallet equality.
 * @param {{cut: Cut|null, reconciliation?: ReconciliationOptions, roundFacts?: readonly RoundFacts[],
 * resetEventIds?: readonly string[], incidents?: readonly Incident[]|null, freshness?: Freshness,
 * availability?: Availability, filters?: Filters, page?: Page}} input
 */
export function buildObservatoryDashboard({ cut, reconciliation = {}, roundFacts = [], resetEventIds, incidents = null,
    freshness, availability = 'ready', filters = {}, page = {} }) {
    if (!availabilityValues.has(availability)) throw new TypeError('Invalid Observatory dashboard availability')
    const filter = readFilters(filters)
    const { fromMs, toMs } = filter
    if (fromMs !== undefined) safeInteger(fromMs)
    if (toMs !== undefined) safeInteger(toMs)
    if (fromMs !== undefined && toMs !== undefined && fromMs > toMs) throw new RangeError('Inverted Observatory date range')
    const paging = /** @type {Page} */ (fields(page, [], ['offset', 'limit']))
    const offset = safeInteger(paging.offset ?? 0)
    const limit = safeInteger(paging.limit ?? 50)
    if (limit < 1 || limit > 100) throw new RangeError('Observatory dashboard page limit must be 1–100')
    const filterSnapshot = { ...filter }
    if (availability === 'loading' || availability === 'error') return unavailable(availability, filterSnapshot, { offset, limit })
    if (cut === null) return unavailable(availability === 'stale' ? 'stale' : 'partial', filterSnapshot, { offset, limit })

    const wallet = walletEvidence(cut, reconciliation, availability, resetEventIds)
    const facts = indexRoundFacts(roundFacts, cut.rounds)
    const rounds = cut.rounds.map(round => ({ row: projectRound(round, facts.get(round.roundId)), accepted: round.accepted, settled: round.settled }))
    const populationKnown = wallet.coverage === complete && !wallet.ambiguousCompletion
    const summary = summarizeRounds(rounds, populationKnown)
    const stale = availability === 'stale' || wallet.stale
    const freshnessView = freshnessCard(cut, freshness, stale)
    const cards = { ...roundCards(summary, wallet.coverage), ...walletCards(wallet),
        freshness: freshnessView, incidents: incidentCard(incidents, cut.epoch) }
    const activity = gameActivity(rounds, filterSnapshot, populationKnown, cut.cutRevision)
    const walletView = walletActivity(wallet, filterSnapshot)
    const roundsPage = roundPage(activity.matches, activity.listKnown, activity.unknownMembershipCount, { offset, limit })
    const flowKeys = /** @type {const} */ (['grants', 'resets', 'adjustments', 'reversals'])
    const hasWalletFlows = flowKeys.some(key => walletView.series[key].table.rows.length > 0)
    const hasAcceptedStakes = activity.series.acceptedStakes.table.rows.length > 0
    const cutPartial = !summary.acceptedKnown || !summary.settledKnown || !summary.openKnown || summary.netCents === null ||
        wallet.result === null || wallet.result.totals === null
    /** @type {State} */
    const state = stale ? 'stale' : cutPartial ? 'partial' : rounds.length === 0 && wallet.commands.length === 0 ? 'empty' : 'ready'
    /** @type {State} */
    const activityState = stale ? 'stale' : activity.partial || walletView.partial ? 'partial'
        : roundsPage.retainedCount === 0 && !hasWalletFlows && !hasAcceptedStakes ? 'empty' : 'ready'
    return { state, overview: { cards }, activity: { state: activityState, filters: filterSnapshot,
        series: { ...activity.series, ...walletView.series }, rounds: roundsPage,
        text: `Filtered cut activity (${activityState}). ${roundsPage.text}` }, reconciliation: wallet.result }
}
