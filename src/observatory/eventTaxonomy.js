// @ts-check
import { COMMIT_MILESTONES, RESULT_KINDS } from '../authority/resultContract.js'

/** @typedef {import('../authority/resultContract.js').ResultKind} ResultKind */
/** @typedef {'stage'|'accepted-start'|'settled-result'|'command-final'} CommitMilestone */
/** @typedef {{kind: 'committed', milestone: 'stage'|'command-final'}
 * | {kind: 'committed', milestone: 'accepted-start', roundId: string, stakeCents: number|null}
 * | {kind: 'committed', milestone: 'settled-result', roundId: string, stakeCents: number|null, grossCents: number|null}
 * | {kind: Exclude<ResultKind, 'committed'>}} AuthorityPayload */
/** @typedef {{rowId: string, amountCents: number|null}} LegacyWalletPayload */
/** @typedef {{rowId: string, gameId: string, stakeCents: number|null, netCents: number|null}} LegacyGamePayload */
/** @typedef {{code: 'projection-failed'|'source-unavailable'|'schema-unsupported'}} DiagnosticPayload */

const diagnosticCodes = new Set(['projection-failed', 'source-unavailable', 'schema-unsupported'])
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,127}$/

/** Plain own-data records only. Never echo raw input in errors. @param {unknown} value */
export function record(value) {
    if (!value || typeof value !== 'object') throw new TypeError('Expected an Observatory record')
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError('Expected an Observatory record')
    return /** @type {Record<string, unknown>} */ (value)
}

/** @param {Record<string, unknown>} value @param {string[]} keys */
export function exactKeys(value, keys) {
    if (Reflect.ownKeys(value).length !== keys.length || keys.some(key => {
        const field = Object.getOwnPropertyDescriptor(value, key)
        return !field || !Object.hasOwn(field, 'value')
    })) throw new TypeError('Unexpected or missing Observatory fields')
}

/** Read a discriminator without running a caller-supplied accessor. @param {Record<string, unknown>} value @param {string} key */
export function tag(value, key) {
    return Object.getOwnPropertyDescriptor(value, key)?.value
}

/** @param {unknown} value */
export function identifier(value) {
    if (typeof value !== 'string' || !idPattern.test(value)) throw new TypeError('Invalid Observatory identifier')
    return value
}

/** @param {unknown} value @param {boolean} [signed] */
export function safeInteger(value, signed = false) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || (!signed && value < 0)) {
        throw new TypeError('Invalid Observatory integer')
    }
    return value === 0 ? 0 : value
}

/** @param {unknown} value @param {boolean} [signed] */
function cents(value, signed = false) {
    return value === null ? null : safeInteger(value, signed)
}

/** @param {unknown} input @returns {Readonly<AuthorityPayload>} */
export function authorityPayload(input) {
    const value = record(input)
    const kind = /** @type {ResultKind} */ (tag(value, 'kind'))
    if (!RESULT_KINDS.includes(kind)) throw new TypeError('Unknown Observatory authority result kind')
    if (kind !== 'committed') {
        exactKeys(value, ['kind'])
        return Object.freeze({ kind })
    }
    const milestone = /** @type {CommitMilestone} */ (tag(value, 'milestone'))
    if (!COMMIT_MILESTONES.includes(milestone)) throw new TypeError('Unknown Observatory commit milestone')
    if (milestone === 'accepted-start') {
        exactKeys(value, ['kind', 'milestone', 'roundId', 'stakeCents'])
        return Object.freeze({ kind, milestone, roundId: identifier(value.roundId), stakeCents: cents(value.stakeCents) })
    }
    if (milestone === 'settled-result') {
        exactKeys(value, ['kind', 'milestone', 'roundId', 'stakeCents', 'grossCents'])
        return Object.freeze({ kind, milestone, roundId: identifier(value.roundId), stakeCents: cents(value.stakeCents), grossCents: cents(value.grossCents) })
    }
    exactKeys(value, ['kind', 'milestone'])
    return Object.freeze({ kind, milestone })
}

/** @param {unknown} input @returns {Readonly<LegacyWalletPayload>} */
export function legacyWalletPayload(input) {
    const value = record(input)
    exactKeys(value, ['rowId', 'amountCents'])
    return Object.freeze({ rowId: identifier(value.rowId), amountCents: cents(value.amountCents, true) })
}

/** @param {unknown} input @returns {Readonly<LegacyGamePayload>} */
export function legacyGamePayload(input) {
    const value = record(input)
    exactKeys(value, ['rowId', 'gameId', 'stakeCents', 'netCents'])
    return Object.freeze({ rowId: identifier(value.rowId), gameId: identifier(value.gameId), stakeCents: cents(value.stakeCents), netCents: cents(value.netCents, true) })
}

/** @param {unknown} input @returns {Readonly<DiagnosticPayload>} */
export function diagnosticPayload(input) {
    const value = record(input)
    exactKeys(value, ['code'])
    const code = /** @type {DiagnosticPayload['code']} */ (value.code)
    if (!diagnosticCodes.has(code)) throw new TypeError('Unknown Observatory diagnostic code')
    return Object.freeze({ code })
}
