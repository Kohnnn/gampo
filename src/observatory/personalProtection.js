// @ts-check
import { exactKeys, identifier, record, safeInteger } from './eventTaxonomy.js'

/** @typedef {import('./schema.js').Coverage} Coverage */
/** @typedef {Readonly<{wallMs: number|null, monotonicMs: number|null}>} Sample */
/** @typedef {Readonly<{start: Sample, end?: Sample|null}>} ActiveInterval */
/** @typedef {Readonly<{sessionId: string, start: Sample, end?: Sample|null,
 * activeIntervals?: readonly ActiveInterval[], reset?: Sample|null}>} Session */
/** @typedef {Readonly<{recordId: string, sessionId: string, settledMonotonicMs: number|null,
 * stakeCents: number|null, grossCents: number|null}>} Settlement */
/** @typedef {Readonly<{enabled?: boolean, reminderAfterMs?: number|null, timeLimitMs?: number|null,
 * spendLimitCents?: number|null, cooldownMs?: number|null, lastReminderAtMonotonicMs?: number|null}>} Preferences */
/** @typedef {Readonly<{startMs: number, endMs: number}>} Window */
/** @typedef {'off'|'unknown'|'below'|'reached'} ThresholdStatus */
/** @typedef {'off'|'unknown'|'ready'|'cooling-down'} CooldownStatus */

/** Opt-in only; an unset (`null`) threshold or cooldown stays off even after enabling. */
export const PERSONAL_PROTECTION_DEFAULTS = Object.freeze({
    enabled: false,
    reminderAfterMs: null,
    timeLimitMs: null,
    spendLimitCents: null,
    cooldownMs: null,
})

const complete = 'complete-within-cut'
/** @type {ReadonlySet<Coverage>} */
const coverageValues = new Set([complete, 'partial', 'capped', 'stale', 'absent', 'corrupt', 'unsupported', 'unknown'])
const settlementKeys = ['recordId', 'sessionId', 'settledMonotonicMs', 'stakeCents', 'grossCents']
const maxCents = BigInt(Number.MAX_SAFE_INTEGER)

/** @param {unknown} value */
function milliseconds(value) {
    return typeof value === 'number' && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null
}

/** @param {Sample|undefined|null} sample */
function monotonic(sample) {
    return milliseconds(sample?.monotonicMs)
}

/** @param {Sample|undefined|null} sample */
function wall(sample) {
    const ms = sample?.wallMs
    return typeof ms === 'number' && Number.isSafeInteger(ms) ? ms : null
}

const unknownActivity = Object.freeze({ activeMs: null, awarenessActiveMs: null })

/** @param {readonly ActiveInterval[]|undefined} intervals @param {Window|null} window @param {number|null} awarenessStartMs */
function measureActivity(intervals, window, awarenessStartMs) {
    if (!intervals || !window) return unknownActivity
    let previousEnd = window.startMs
    let activeMs = 0
    let awarenessActiveMs = 0
    for (let i = 0; i < intervals.length; i++) {
        const interval = intervals[i]
        const startMs = monotonic(interval?.start)
        const open = interval?.end == null
        const endMs = open ? window.endMs : monotonic(interval.end)
        if (startMs === null || endMs === null || startMs < previousEnd || endMs < startMs
            || endMs > window.endMs || (open && i !== intervals.length - 1)) return unknownActivity
        activeMs += endMs - startMs
        if (awarenessStartMs !== null && endMs > awarenessStartMs) {
            awarenessActiveMs += endMs - Math.max(startMs, awarenessStartMs)
        }
        previousEnd = endMs
    }
    return { activeMs, awarenessActiveMs: awarenessStartMs === null ? null : awarenessActiveMs }
}

/** @param {bigint|null} value */
function cents(value) {
    return value === null || value < -maxCents || value > maxCents ? null : Number(value)
}

/** @param {bigint|null} net */
function spent(net) {
    return net === null ? null : cents(net < 0n ? -net : 0n)
}

/** @param {Coverage} coverage @param {number|null} settledCount @param {bigint|null} stake @param {bigint|null} gross */
function historySummary(coverage, settledCount, stake, gross) {
    const net = stake === null || gross === null ? null : gross - stake
    return Object.freeze({ coverage, settledCount, settledStakeCents: cents(stake), settledGrossCents: cents(gross),
        settledNetCents: cents(net), spentCents: spent(net) })
}

/** @param {Coverage} coverage */
function unknownSettlements(coverage) {
    return { history: historySummary(coverage, null, null, null), awarenessSpentCents: null }
}

/** @param {readonly Settlement[]|undefined} settlements @param {Coverage} coverage @param {string|null} sessionId
 * @param {Window|null} window @param {number|null} awarenessStartMs @param {boolean} resetApplied */
function summarizeSettlements(settlements, coverage, sessionId, window, awarenessStartMs, resetApplied) {
    if (coverage !== complete) return unknownSettlements(coverage)
    if (!settlements || sessionId === null) return unknownSettlements('absent')
    if (!Array.isArray(settlements)) throw new TypeError('Expected an Observatory settlement fixture list')

    /** @type {Map<string, Omit<Settlement, 'recordId'>>} */
    const byId = new Map()
    let count = 0
    /** @type {bigint|null} */
    let stake = 0n
    /** @type {bigint|null} */
    let gross = 0n
    /** @type {bigint|null} */
    let windowNet = window && awarenessStartMs !== null ? 0n : null
    for (const fixture of settlements) {
        const row = record(fixture)
        exactKeys(row, settlementKeys)
        const id = identifier(row.recordId)
        const attribution = identifier(row.sessionId)
        const recordedTime = row.settledMonotonicMs
        const settledMs = milliseconds(recordedTime)
        if (settledMs === null && recordedTime !== null) throw new TypeError('Invalid Observatory settlement timestamp')
        const stakeCents = row.stakeCents === null ? null : safeInteger(row.stakeCents)
        const grossCents = row.grossCents === null ? null : safeInteger(row.grossCents)
        const previous = byId.get(id)
        if (previous) {
            if (previous.sessionId !== attribution || previous.settledMonotonicMs !== settledMs
                || previous.stakeCents !== stakeCents || previous.grossCents !== grossCents) {
                return unknownSettlements('corrupt')
            }
            continue
        }
        byId.set(id, { sessionId: attribution, settledMonotonicMs: settledMs, stakeCents, grossCents })
        if (attribution !== sessionId) continue
        count++
        if (stake !== null) stake = stakeCents === null ? null : stake + BigInt(stakeCents)
        if (gross !== null) gross = grossCents === null ? null : gross + BigInt(grossCents)
        if (windowNet === null || !window || awarenessStartMs === null) continue
        if (settledMs === null) windowNet = null
        else if (settledMs <= window.endMs && (resetApplied ? settledMs > awarenessStartMs : settledMs >= awarenessStartMs)) {
            windowNet = stakeCents === null || grossCents === null ? null : windowNet + BigInt(grossCents) - BigInt(stakeCents)
        }
    }
    return { history: historySummary(coverage, count, stake, gross), awarenessSpentCents: spent(windowNet) }
}

/** @param {boolean} enabled @param {number|null|undefined} setting @param {number|null} value
 * @param {string} reachedMessage @param {boolean} [practiceCents] */
function evaluateThreshold(enabled, setting, value, reachedMessage, practiceCents = false) {
    /** @type {ThresholdStatus} */
    let status = 'off'
    let threshold = null
    if (enabled && setting != null) {
        threshold = practiceCents && !Number.isSafeInteger(setting) ? null : milliseconds(setting)
        status = threshold === null || value === null ? 'unknown' : value >= threshold ? 'reached' : 'below'
    }
    return Object.freeze({ status, threshold, message: status === 'reached' ? reachedMessage : null })
}

/** @param {CooldownStatus} status @param {number|null} [remainingMs] */
function cooldownResult(status, remainingMs = null) {
    return Object.freeze({ status, remainingMs })
}

/** @param {ThresholdStatus} reminderStatus @param {Preferences} preferences @param {Window|null} window
 * @param {number|null} awarenessStartMs @param {boolean} resetApplied */
function evaluateCooldown(reminderStatus, preferences, window, awarenessStartMs, resetApplied) {
    const setting = preferences.cooldownMs ?? PERSONAL_PROTECTION_DEFAULTS.cooldownMs
    if (reminderStatus === 'off' || setting === null) return cooldownResult('off')
    const duration = milliseconds(setting)
    const last = preferences.lastReminderAtMonotonicMs
    if (duration === null || !window || awarenessStartMs === null || last === undefined) return cooldownResult('unknown')
    if (last === null) return cooldownResult('ready', 0)
    const lastAt = milliseconds(last)
    if (lastAt === null || lastAt < window.startMs || lastAt > window.endMs) return cooldownResult('unknown')
    if (resetApplied && lastAt <= awarenessStartMs) return cooldownResult('ready', 0)
    const remainingMs = duration - (window.endMs - lastAt)
    return remainingMs > 0 ? cooldownResult('cooling-down', remainingMs) : cooldownResult('ready', 0)
}

/**
 * Project caller-supplied local synthetic practice observations only. This is
 * read-only awareness, never an admission or settlement policy. A reminder, limit,
 * cooldown, opt-out, or reset cannot interrupt, freeze, reroll, or erase an
 * accepted obligation or change its rules. The interface takes no obligations,
 * game actions, wallet effects, storage, or notification callbacks.
 *
 * All monotonic samples and reminder/settlement timestamps must come from the
 * same clock origin for this session. Across reloads or origin changes, start
 * a separately attributed session or leave incomparable timing evidence unknown;
 * never join origins by wall time. A null monotonic sample or a missing open-session
 * `now` withholds durations. An explicit end freezes the observation even if `now`
 * changes. `wallSkewMs` is endpoint wall delta minus monotonic elapsed, diagnostic only.
 * Active intervals are complete chronological evidence when supplied (`[]` means
 * no activity); only the last interval can be open, through the observed endpoint.
 *
 * Settlements are explicitly final, session-attributed wager fixtures in integer
 * hundredths of practice GC. Do not supply open stakes, voids, grants, balance
 * resets, or other non-wager effects. Equal deliveries coalesce; conflicting IDs
 * withhold results. Only an explicit complete list proves totals (including zero).
 * History includes all attributed finals, even after session end. A null amount
 * withholds dependent totals; a null settlement timestamp withholds awareness
 * spend but not historical totals. Unsafe integer totals are not reported.
 *
 * Awareness uses elapsed time and nonnegative net spend (stake minus gross,
 * floored at zero) in the observed window. Reset clips activity and re-bases
 * elapsed, spend and cooldown without changing history: finals and prior
 * reminders at or before the reset belong to the preceding window. A reset with
 * incomparable timing leaves awareness unknown. Thresholds are inclusive; null
 * settings mean off, and a reached threshold supplies only voluntary summary
 * text. Cooldown is separate from threshold eligibility: an omitted last-reminder
 * timestamp is unknown and explicit null proves no prior reminder in this session.
 * @param {Readonly<{session?: Session|null, now?: Sample|null, settlements?: readonly Settlement[],
 * settlementCoverage?: Coverage, preferences?: Preferences}>} [input]
 */
export function buildPersonalProtection({ session, now, settlements, settlementCoverage = 'unknown',
    preferences = PERSONAL_PROTECTION_DEFAULTS } = {}) {
    const status = !session ? 'absent' : session.end == null ? 'active' : 'ended'
    const sessionId = session ? identifier(session.sessionId) : null
    const start = session?.start
    const endpoint = session?.end ?? now
    const startMs = monotonic(start)
    const endMs = monotonic(endpoint)
    const window = startMs !== null && endMs !== null && endMs >= startMs ? { startMs, endMs } : null
    const elapsedMs = window ? window.endMs - window.startMs : null
    const startWall = wall(start)
    const endWall = wall(endpoint)
    const wallSkewMs = elapsedMs !== null && startWall !== null && endWall !== null ? endWall - startWall - elapsedMs : null

    const reset = session?.reset
    const resetMs = monotonic(reset)
    const resetApplied = resetMs !== null && window !== null && resetMs >= window.startMs && resetMs <= window.endMs
    const resetStatus = reset == null ? 'none' : resetApplied ? 'applied' : 'unknown'
    const awarenessStartMs = reset == null ? window?.startMs ?? null : resetApplied ? resetMs : null
    const { activeMs, awarenessActiveMs } = measureActivity(session?.activeIntervals, window, awarenessStartMs)
    const awarenessElapsedMs = window && awarenessStartMs !== null ? window.endMs - awarenessStartMs : null
    const coverage = coverageValues.has(settlementCoverage) ? settlementCoverage : 'unknown'
    const { history, awarenessSpentCents } = summarizeSettlements(settlements, coverage, sessionId, window,
        awarenessStartMs, resetApplied)

    const enabled = (preferences.enabled ?? PERSONAL_PROTECTION_DEFAULTS.enabled) === true
    const reminder = evaluateThreshold(enabled, preferences.reminderAfterMs, awarenessElapsedMs,
        'You reached your voluntary time reminder.')
    const timeLimit = evaluateThreshold(enabled, preferences.timeLimitMs, awarenessElapsedMs,
        'You reached your chosen time limit.')
    const spendLimit = evaluateThreshold(enabled, preferences.spendLimitCents, awarenessSpentCents,
        'You reached your chosen practice-credit limit.', true)
    return Object.freeze({
        boundary: 'read-only-awareness',
        session: Object.freeze({ status, elapsedMs, activeMs, wallSkewMs }),
        history,
        awareness: Object.freeze({ enabled, resetStatus, elapsedMs: awarenessElapsedMs, activeMs: awarenessActiveMs,
            spentCents: awarenessSpentCents, reminder, timeLimit, spendLimit,
            cooldown: evaluateCooldown(reminder.status, preferences, window, awarenessStartMs, resetApplied) }),
    })
}
