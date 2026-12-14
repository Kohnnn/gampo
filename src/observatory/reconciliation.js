// @ts-check
import { exactKeys, identifier, record, safeInteger, tag } from './eventTaxonomy.js'

/** @typedef {ReturnType<typeof import('./projections.js').createObservatoryCut>} Cut */
/** @typedef {import('./schema.js').Coverage} Coverage */
/** @typedef {Readonly<{epoch: string, cutRevision: number, eventId: string} & (
 * {kind: 'grant'|'adjustment'|'reversal', amountCents: number|null} | {kind: 'none', amountCents?: 0}
 * )>} CommandEffect */

const completeCoverage = 'complete-within-cut'
/** @type {ReadonlySet<Coverage>} */
const coverageValues = new Set([completeCoverage, 'partial', 'capped', 'stale', 'absent', 'corrupt', 'unsupported', 'unknown'])
const commandKeys = ['epoch', 'cutRevision', 'eventId', 'kind']
const valuedCommandKeys = [...commandKeys, 'amountCents']
const maxCents = BigInt(Number.MAX_SAFE_INTEGER)

/** @param {bigint} cents */
function checkedCents(cents) {
    if (cents < -maxCents || cents > maxCents) throw new RangeError('Unsafe Observatory reconciliation total')
    return Number(cents)
}

/** @param {readonly CommandEffect[]} rows @param {string} epoch @param {number} cutRevision */
function commandAnnotations(rows, epoch, cutRevision) {
    if (!Array.isArray(rows)) throw new TypeError('Expected Observatory command effects array')
    if (rows.length === 0) return null
    /** @type {Map<string, {kind: CommandEffect['kind'], amountCents: number|null}>} */
    const annotations = new Map()
    for (const row of rows) {
        const effect = record(row)
        const kind = tag(effect, 'kind')
        if (kind !== 'grant' && kind !== 'adjustment' && kind !== 'reversal' && kind !== 'none') {
            throw new TypeError('Invalid Observatory command effect kind')
        }
        const omittedAmount = kind === 'none' && !Object.hasOwn(effect, 'amountCents')
        exactKeys(effect, omittedAmount ? commandKeys : valuedCommandKeys)
        if (effect.epoch !== epoch || effect.cutRevision !== cutRevision) {
            throw new TypeError('Foreign Observatory command effect')
        }
        const eventId = identifier(effect.eventId)
        const amountCents = omittedAmount ? 0 : effect.amountCents === null ? null
            : safeInteger(effect.amountCents, kind === 'adjustment' || kind === 'reversal')
        if (kind === 'none' && amountCents !== 0) throw new TypeError('Nonzero Observatory no-effect amount')
        const previous = annotations.get(eventId)
        if (!previous) annotations.set(eventId, { kind, amountCents })
        else if (previous.kind !== kind || previous.amountCents !== amountCents) {
            throw new TypeError('Conflicting Observatory command effect')
        }
    }
    return annotations
}

/**
 * Reconciles a supplied synthetic authority cut. The caller supplies coverage and
 * independently observed opening/closing balances for the same epoch and window.
 * Commands require explicit synthetic annotations (including `none`) bound to
 * this cut and a committed command-final; amounts are integer practice GC cents.
 *
 * Only split accepted-start/settled-result accounting is supported. An accepted
 * debit may remain open; a settled-result without in-cut acceptance could be a
 * standalone atomic debit+gross or have a pre-opening debit. This interface
 * proves neither, so the cut is incomplete and settled stake is never a debit.
 *
 * Null totals mean effects are incomplete, not that no effects occurred. Known
 * effects and opening may yield an expected closing without an observed closing;
 * the residual still requires both boundaries. Legacy window status is separate.
 * @param {{cut: Cut, openingCents?: number|null, closingCents?: number|null,
 * coverage?: Coverage, commandEffects?: readonly CommandEffect[]}} input
 */
export function reconcilePracticeCredits({ cut, openingCents = null, closingCents = null, coverage = 'unknown', commandEffects = [] }) {
    const { epoch, cutRevision, rounds, streams } = cut
    const opening = openingCents === null ? null : safeInteger(openingCents)
    const closing = closingCents === null ? null : safeInteger(closingCents)
    if (!coverageValues.has(coverage)) throw new TypeError('Invalid Observatory coverage')
    const annotations = commandAnnotations(commandEffects, epoch, cutRevision)
    let complete = coverage === completeCoverage && !rounds.some(round => round.settled !== null && round.accepted === null)
    let grants = 0n
    let adjustments = 0n
    let acceptedDebits = 0n
    let committedGross = 0n
    let reversals = 0n
    for (const event of streams.authority) {
        const { payload } = event
        if (payload.kind === 'unknown') complete = false
        if (payload.kind !== 'committed') continue
        const rowComplete = event.coverage === completeCoverage
        switch (payload.milestone) {
            case 'accepted-start':
                if (!rowComplete || payload.stakeCents === null) complete = false
                else if (complete) acceptedDebits += BigInt(payload.stakeCents)
                break
            case 'settled-result':
                if (!rowComplete || payload.grossCents === null) complete = false
                else if (complete) committedGross += BigInt(payload.grossCents)
                break
            case 'command-final': {
                const effect = annotations?.get(event.eventId)
                annotations?.delete(event.eventId)
                if (!rowComplete || !effect || effect.amountCents === null) complete = false
                else if (complete) {
                    switch (effect.kind) {
                        case 'grant': grants += BigInt(effect.amountCents); break
                        case 'adjustment': adjustments += BigInt(effect.amountCents); break
                        case 'reversal': reversals += BigInt(effect.amountCents); break
                    }
                }
                break
            }
        }
    }
    if (annotations?.size) throw new TypeError('Observatory command effect lacks a committed command-final')

    const totals = complete ? Object.freeze({
        grantCents: checkedCents(grants),
        adjustmentCents: checkedCents(adjustments),
        acceptedDebitCents: checkedCents(acceptedDebits),
        committedGrossCents: checkedCents(committedGross),
        authorizedReversalCents: checkedCents(reversals),
    }) : null
    const expected = complete && opening !== null
        ? BigInt(opening) + grants + adjustments - acceptedDebits + committedGross + reversals : null
    const residual = expected !== null && closing !== null ? BigInt(closing) - expected : null
    return Object.freeze({
        scope: 'authority-cut', epoch, cutRevision, coverage,
        openingCents: opening,
        closingCents: closing,
        totals,
        expectedClosingCents: expected === null ? null : checkedCents(expected),
        residualCents: residual === null ? null : checkedCents(residual),
        status: residual === null ? 'incomplete' : residual === 0n ? 'balanced' : 'unexplained',
        legacyStatus: streams.legacyWallet.length || streams.legacyGame.length ? 'legacy-unjoined' : null,
    })
}
