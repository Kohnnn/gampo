// QA28 isolated #28 fixture scenarios.
//
// Authoritative shared seam (verbatim):
//   createFixture(factory, onWitness = () => {}) -> per-client async call(step, input = {})
//     -> { result, snapshot? }
//   snapshot = { rows, state: [balanceCents, sequence, revision, cursor] }
//
// No envelope wrappers, no auto-funding, no resets, no legacy adapters.
// Test-only damage and faults stay test-only; no product imports.

import {
    EPOCH, CURSOR_ONE, CAPACITY, DB_NAME, DB_VERSION, STORE,
    canonical, Fixture, preflight,
} from './wallet.mjs'

const describe = error => error ? String(error?.stack || error?.message || error) : null
const envelope = value => value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value

function validId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(id)
}

function closedStart(input) {
    const allowed = new Set(['id', 'stake', 'generation', 'fault', 'preCommit', 'operationId'])
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'invalid-input' }
    if (Object.keys(input).some(k => !allowed.has(k))) return { error: 'invalid-input' }
    if (!validId(input.id)) return { error: 'invalid-input' }
    if (!Number.isSafeInteger(input.stake) || input.stake <= 0 || input.stake > 1000000) return { error: 'invalid-input' }
    if (input.generation !== undefined && (!Number.isSafeInteger(input.generation) || input.generation < 0)) return { error: 'invalid-input' }
    return { id: input.id, stake: input.stake, generation: input.generation, fault: input.fault ?? input.preCommit }
}

function closedFinish(input) {
    const allowed = new Set(['id', 'generation', 'fault', 'preCommit', 'operationId'])
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'invalid-input' }
    if (Object.keys(input).some(k => !allowed.has(k))) return { error: 'invalid-input' }
    if (!validId(input.id)) return { error: 'invalid-input' }
    if (input.generation !== undefined && (!Number.isSafeInteger(input.generation) || input.generation < 0)) return { error: 'invalid-input' }
    return { id: input.id, generation: input.generation, fault: input.fault ?? input.preCommit }
}

function requireId(input) {
    const id = input?.id ?? input?.operationId
    if (!validId(id)) return null
    return id
}

const REFUSED = code => ({ kind: 'not-admitted', code })

function view(fixture) {
    return fixture.snapshot()
}

// Bounded read-back for a fault run. If the database is left unusable the
// caller still gets a truthful envelope instead of waiting on another open.
// The failure is reported as `unobserved` with `rows: null`, never as an empty
// database: `rows: []` is the legitimate post-abort image and must not be
// indistinguishable from "could not read".
const FAULT_SNAPSHOT_TIMEOUT_MS = 2000
const UNOBSERVED = Object.freeze({ status: 'unobserved', rows: null, state: null })
function readBounded(read) {
    let timer = null
    const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve(UNOBSERVED), FAULT_SNAPSHOT_TIMEOUT_MS)
    })
    return Promise.race([Promise.resolve().then(read).catch(() => UNOBSERVED), timeout])
        .finally(() => { if (timer !== null) clearTimeout(timer) })
}

async function observeBootstrapRollback(factory) {
    // A read through Fixture.snapshot() can create a schema. Use the
    // catalog to observe absence without issuing another open request.
    if (typeof factory?.databases !== 'function') return UNOBSERVED
    const entries = await factory.databases()
    if (!Array.isArray(entries)) return UNOBSERVED
    for (const entry of entries) {
        if (typeof entry?.name !== 'string' || !Number.isSafeInteger(entry.version)
            || entry.version < 1 || entry.name === DB_NAME) return UNOBSERVED
    }
    return { status: 'absent', rows: [] }
}

export function createFixture(factory, onWitness = () => {}) {
    const fixture = new Fixture(factory, onWitness)

    async function call(step, input = {}) {
        const data = input ?? {}
        switch (step) {
            case 'setup': {
                const balance = Number.isSafeInteger(data.balance) ? data.balance : 101
                const result = await fixture.setup({ balance, fault: data.fault })
                let snapshot
                if (data.fault === 'abort-after-put' && result.result?.kind === 'aborted') {
                    snapshot = await readBounded(() => observeBootstrapRollback(fixture.factory))
                } else if (data.fault && result.result?.kind === 'unknown') {
                    snapshot = UNOBSERVED
                } else {
                    snapshot = data.fault ? await readBounded(() => view(fixture)) : await view(fixture)
                }
                return { result: envelope(result.result), snapshot, error: envelope(result.error ?? null) }
            }

            case 'snapshot': {
                return { result: { kind: 'observed', code: 'snapshot-readonly' }, snapshot: await view(fixture) }
            }

            case 'start': {
                const checked = closedStart(data)
                if (checked.error) return { result: REFUSED(checked.error), snapshot: await view(fixture) }
                const result = await fixture.accept(checked)
                return {
                    result: envelope(result.result),
                    snapshot: await view(fixture),
                    completion: result.completion ? envelope(result.completion) : undefined,
                    error: result.result?.nativeError ? envelope({ name: result.result.nativeError.name }) : undefined,
                }
            }

            case 'finish': {
                const checked = closedFinish(data)
                if (checked.error) return { result: REFUSED(checked.error), snapshot: await view(fixture) }
                const result = await fixture.finish(checked)
                return {
                    result: envelope(result.result),
                    snapshot: await view(fixture),
                    completion: result.completion ? envelope(result.completion) : undefined,
                    error: result.result?.nativeError ? envelope({ name: result.result.nativeError.name }) : undefined,
                }
            }

            case 'recover': {
                const checked = closedFinish(data)
                if (checked.error) return { result: REFUSED(checked.error), snapshot: await view(fixture) }
                const result = await fixture.recover(checked)
                return { result: envelope(result.result), snapshot: await view(fixture) }
            }

            case 'close': {
                const result = await fixture.closeAdmission()
                return { result: envelope(result), snapshot: await view(fixture) }
            }

            case 'ack': {
                const id = requireId(data)
                if (!validId(id)) return { result: REFUSED('invalid-input'), snapshot: await view(fixture) }
                const result = await fixture.acknowledge({ id })
                return { result: envelope(result.result), snapshot: await view(fixture) }
            }

            case 'damage': {
                const kind = data.kind ?? 'due'
                const result = await fixture.damage({ kind, id: data.id ?? requireId(data) })
                return { result: envelope(result.result), snapshot: await view(fixture) }
            }

            case 'quota': {
                // Quota is applied by the driver through a real native storage
                // constraint before this call. The fixture only performs the
                // real oversized put inside the transaction.
                if (data.mode === 'clear') {
                    return { result: { kind: 'observed', code: 'quota-clear' }, snapshot: await view(fixture) }
                }
                const stepName = data.step ?? 'start'
                const checked = stepName === 'finish'
                    ? closedFinish({ ...data, id: data.id ?? data.operationId })
                    : closedStart({ ...data, id: data.id ?? data.operationId, stake: data.stake ?? 25 })
                if (checked.error) return { result: REFUSED(checked.error), snapshot: await view(fixture) }
                checked.fault = 'quota'
                const result = stepName === 'finish'
                    ? await fixture.finish(checked)
                    : await fixture.accept(checked)
                return {
                    result: envelope(result.result),
                    snapshot: await view(fixture),
                    completion: result.completion ? envelope(result.completion) : undefined,
                    error: result.result?.nativeError ? envelope({ name: result.result.nativeError.name }) : undefined,
                }
            }

            default:
                throw new TypeError(`unknown QA28 fixture step: ${String(step)}`)
        }
    }

    return call
}

// ---------------------------------------------------------------------------
// Native open/transaction trace (diagnostic only)
//
// The previous native run failed inside the FIRST bootstrap and the receipt
// could not say which request stalled: a queued open, an open that succeeded
// but whose readback never settled, or a transaction that never fired its
// terminal event all look identical afterwards. This wraps the factory so a
// native run records WHEN each of those moments happened, per request.
//
// Additive listeners only. The returned request and connection ARE the native
// objects: proxying them would break IndexedDB's brand checks
// (InvalidStateError on every property read), so nothing is shadowed.
// ---------------------------------------------------------------------------

// Monotonic milliseconds since this wrapper was created. performance.now() is
// deliberately not used: it can be coarsened or rebased inside a browser
// origin, and the trace only needs consistent ordering within one run.
let traceOrigin = null
function traceNow() {
    const nav = globalThis.performance
    const t = typeof nav?.now === 'function' ? nav.now() : Date.now()
    if (traceOrigin === null) traceOrigin = t
    return Math.round((t - traceOrigin) * 1000) / 1000
}

// Chromium reports `blocked` with no further event until the other connection
// closes, so a stall and a slow-but-healthy open are only distinguishable by
// WHEN these fire relative to the caller's deadline.
//
// Coverage matters as much as timing. The bootstrap fault takes its handle
// during `upgradeneeded`, aborts that versionchange transaction, and closes the
// handle BEFORE the open reports error - so instrumenting only on `success`
// would miss the exact close under investigation. The upgrade transaction and
// the handle are therefore observed inside `upgradeneeded`, first.
export const TRACE_MAX_RECORDS = 2048
export const TRACE_MAX_BYTES = 512

export function traceFactory(factory, emit = () => {}, label = 'fixture') {
    let seq = 0
    let dropped = 0
    // Native connections are recorded once; wrapping the same handle twice
    // would emit duplicate close events and could double-count transactions.
    const wrapped = new WeakSet()
    // Whether the native methods accepted assignment. Silent failure here would
    // quietly reduce coverage, so the outcome is reported in the trace itself.
    const coverage = { transactionWrapped: false, closeWrapped: false }
    const record = (type, detail) => {
        try {
            const payload = { type, label, at: traceNow(), ...detail }
            // Bound what a 150s run can retain: validate by serialized size,
            // keep a dropped count so truncation is visible, not silent.
            const size = JSON.stringify(payload).length
            if (size > TRACE_MAX_BYTES) {
                dropped += 1
                // Forward the drop now: the page counter alone is invisible to
                // the receipt, so an oversize record would vanish silently.
                // It carries no label, because a long label is what made the
                // record oversize and would blow the bound again.
                try { emit({ type: 'trace:dropped', at: traceNow(), oversize: size }) } catch { /* best-effort */ }
                return
            }
            emit(payload)
        } catch { /* witness must never break the fixture */ }
    }
    // A transaction event carries TWO different facts and they must not be
    // conflated:
    //   token      - the call live when the transaction was ISSUED
    //   connection - which open delivered the connection it runs on
    // A second setup can join an already-pending open, so its transactions run
    // on the first open's connection. Attributing the work to the open's token
    // would credit a later call with an earlier connection's activity; read the
    // caller token for that, and order/mode/ids for timing.
    const watchTransaction = (tx, connection, connectionToken) => {
        if (!tx || typeof tx.addEventListener !== 'function') return null
        const tid = ++seq
        const token = globalThis.__qa28Token ?? null
        const at = detail => ({ requestId: connection, connectionToken, token, transactionId: tid, ...detail })
        record('tx:open', at({ mode: tx.mode ?? null }))
        try {
            tx.addEventListener('complete', () => record('tx:complete', at({})))
            tx.addEventListener('abort', () => record('tx:abort', at({})))
        } catch { /* best-effort */ }
        return tid
    }
    // Observe this handle's transaction() and close(). Bound to the ORIGINAL
    // handle so Chromium cannot see a receiver mismatch.
    const wrapConnection = (db, requestId, token) => {
        if (!db || typeof db !== 'object' || wrapped.has(db)) return db
        wrapped.add(db)
        // `connectionToken` is the PROVENANCE tag for this handle: it identifies
        // which call's open created the connection, not which call later used
        // it. Transaction events carry their own caller `token` as well.
        const at = detail => ({ requestId, connectionToken: token, ...detail })
        let transactionWrapped = false
        let closeWrapped = false
        try {
            const openTransaction = db.transaction.bind(db)
            db.transaction = (...args) => {
                const tx = openTransaction(...args)
                watchTransaction(tx, requestId, token)
                return tx
            }
            transactionWrapped = true
            coverage.transactionWrapped = true
        } catch { /* frozen connection: coverage records the shortfall */ }
        try {
            const close = db.close.bind(db)
            db.close = () => {
                record('connection:close:call', at({}))
                const out = close()
                record('connection:close:return', at({}))
                return out
            }
            closeWrapped = true
            coverage.closeWrapped = true
        } catch { /* frozen connection */ }
        // Report whether native assignment actually took, so reduced coverage
        // is visible in the receipt rather than silently assumed.
        record('connection:wrapped', at({ transaction: transactionWrapped, close: closeWrapped }))
        return db
    }
    const instrument = request => {
        const id = ++seq
        // Capture the request token ONCE, when the open is issued. Reading it
        // at event time would misattribute a delayed event (a queued open, a
        // late abort) to whatever call happened to be current when it fired.
        const token = globalThis.__qa28Token ?? null
        const at = detail => ({ requestId: id, token, ...detail })
        record('open:issued', at({}))
        for (const type of ['blocked', 'error', 'success']) {
            try { request.addEventListener(type, () => record(`open:${type}`, at({}))) } catch { /* best-effort */ }
        }
        // Registered BEFORE the fixture's own handler runs, so the panic path
        // that aborts and closes inside upgradeneeded is still observed.
        try {
            request.addEventListener('upgradeneeded', event => {
                record('open:upgradeneeded', at({ oldVersion: event?.oldVersion ?? null }))
                // The versionchange transaction is where the native abort and
                // the fault's own close both happen.
                record('tx:upgrade', at({}))
                watchTransaction(event?.target?.transaction ?? null, id, token)
                try { wrapConnection(event?.target?.result ?? null, id, token) } catch { /* not yet owned */ }
            })
        } catch { /* best-effort */ }
        // A normal open delivers its handle here and the fixture reads it.
        try {
            request.addEventListener('success', () => {
                try { wrapConnection(request.result, id, token) } catch { /* already owned */ }
            })
        } catch { /* best-effort */ }
        return request
    }
    const open = factory.open.bind(factory)
    const traced = Object.create(factory)
    traced.open = (...args) => instrument(open(...args))
    // Web IDL methods need the actual IDBFactory as their receiver.
    if (typeof factory.databases === 'function') traced.databases = factory.databases.bind(factory)
    // Expose the drop counter so the receipt can state whether it truncated.
    traced.traceDropped = () => dropped
    return traced
}

export {
    EPOCH, CURSOR_ONE, CAPACITY, DB_NAME, DB_VERSION, STORE,
    canonical, preflight,
}
