// QA28 isolated #28 mechanics wallet. Test-only, dependency-free ES module.
//
// One IndexedDB database at version 1 with exactly one object store named
// `records`. Every scope-changing operation happens in one strict readwrite
// transaction whose scope includes the metadata key, so concurrent tabs are
// serialized by IndexedDB itself. Native `complete` is the commit witness;
// `put.onsuccess` is never treated as durable. No caller payout is trusted:
// the fixture reducer is [cursor 0 -> 50c, cursor 1 -> 0c] and advances.

export const DB_NAME = 'qa28_fixture_v1'
export const DB_VERSION = 1
export const STORE = 'records'
export const EPOCH = 1
export const CURSOR = Object.freeze([50, 0])
export const CURSOR_ONE = Object.freeze([1, 0])
export const PROTOCOL = 1
export const RESULT_KINDS = Object.freeze(['ready', 'observed', 'committed', 'rejected', 'not-admitted', 'aborted', 'unknown', 'superseded'])
export const PAYOUTS = Object.freeze([50, 0])

// Admission codes are deliberately capped to bounded fixture conditions.
// Capacity/admission refusal is one public not-admitted envelope with an
// auditable `code`: no synthetic rejection, no hidden economic result.
export const ADMISSION_REASON = Object.freeze({
    invalidInput: 'invalid-input', idConflict: 'id-conflict', unavailableStorage: 'unavailable-storage',
    incompatible: 'incompatible', missing: 'missing', gateClosed: 'gate-closed', staleWriter: 'stale-writer',
    capacity: 'capacity', checkpointPending: 'checkpoint-pending',
})
export const DUE_KEY_SLOTS = Object.freeze(['finish', 'credited', 'released', 'witness'])

// Bounded fixture profile. Two accepted bundles plus one rejection slot,
// each with its signed effect rows; held finish capacity and encoded-byte
// headroom are reserved before a new intent can be admitted.
export const CAPACITY = Object.freeze({
    maxAcceptedBundles: 2,
    maxRejections: 1,
    maxRecords: 32,
    maxBytes: 64 * 1024,
    bytesPerRecordHeadroom: 512,
    maxStakeCents: 1000000,
    maxIdLength: 32,
})

const ADMISSION_CODES = new Set(Object.values(ADMISSION_REASON))
const ABORT_CODES = new Set(['quota', 'security', 'explicit-abort', 'connection-abort', 'transaction-error'])

// Bounded weights for the test-only bootstrap abort and for opening the
// database. A native terminal event is expected in milliseconds; these exist
// so a missing event reports a bounded non-abort outcome instead of hanging
// the caller forever. The native 150s run proved the unbounded case: an
// abandoned open left a live connection holding the name, and the next open
// queued behind it forever with no success, error or blocked event.
const DEFAULT_BOOTSTRAP_FAULT_TIMEOUT_MS = 2000
function bootstrapTimeoutMs() {
    const override = Number(globalThis.__qa28BootstrapTimeoutMs)
    return override > 0 ? override : DEFAULT_BOOTSTRAP_FAULT_TIMEOUT_MS
}
// Read per open, not at module load, so a test can prove the bound without
// waiting it out regardless of import order.
const DEFAULT_OPEN_TIMEOUT_MS = 5000
function openTimeoutMs() {
    const override = Number(globalThis.__qa28OpenTimeoutMs)
    return override > 0 ? override : DEFAULT_OPEN_TIMEOUT_MS
}

// Test-only real quota cut payload. The put must exceed the applied 32 MiB
// origin quota so the native write aborts the transaction. A compressible
// string is not enough: every level of the fake and native IDB path may
// compress a long run of one character (Snappy is the observed case), so the
// payload is a real Uint8Array of cryptographic random bytes. It is filled
// synchronously in <=64 KiB subarrays both to stay clear of argument/stack
// limits in `getRandomValues` and to keep the whole value allocated before the
// transaction can time out. Never share one instance across legs: each put
// builds its own value.
const QUOTA_FILLER_BYTES = 64 * 1024 * 1024
const QUOTA_FILLER_CHUNK = 64 * 1024
function quotaFiller() {
    const bytes = new Uint8Array(QUOTA_FILLER_BYTES)
    for (let offset = 0; offset < bytes.length; offset += QUOTA_FILLER_CHUNK) {
        globalThis.crypto.getRandomValues(bytes.subarray(offset, Math.min(offset + QUOTA_FILLER_CHUNK, bytes.length)))
    }
    return bytes
}

// ---------------------------------------------------------------------------
// Pure helpers (no storage side effects)
// ---------------------------------------------------------------------------

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

// Bounded transport projection. ONLY the test-only `quota-filler` row's
// payload is ever replaced; its typed key is preserved verbatim and its size
// is reported, so a projection can never excuse a mutation: a caller that
// requires the key to be absent still sees it. Without this, cloning the
// 64 MiB typed payload (JSON round-trip of a Uint8Array) both explodes memory
// and makes the terminal receipt unstringifiable, which is how a faulty
// commit previously produced a RangeError instead of parseable FAIL evidence.
const TRANSPORT_TEXT_BYTES = 4096
function boundedPayload(payload) {
    if (payload === undefined) return { transport: 'absent' }
    if (ArrayBuffer.isView(payload)) {
        return { transport: 'omitted', kind: payload.constructor?.name ?? 'typed-array', bytes: payload.byteLength }
    }
    if (typeof payload === 'string' && payload.length > TRANSPORT_TEXT_BYTES) {
        return { transport: 'omitted', kind: 'string', bytes: payload.length }
    }
    return clone(payload)
}
function isQuotaFiller(row) {
    return Array.isArray(row?.id) && row.id[1] === 'quota-filler'
}
function transportRow(row) {
    if (!isPlainObject(row) || !isQuotaFiller(row)) return clone(row)
    const { payload, ...rest } = row
    return { ...clone(rest), payload: boundedPayload(payload) }
}
function transportRows(rows) {
    return Array.isArray(rows) ? rows.map(transportRow) : rows
}

function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
    if (isPlainObject(value)) {
        const keys = Object.keys(value).sort()
        return `{${keys.map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
    }
    return JSON.stringify(value) ?? 'null'
}

function freezeDeep(value) {
    if (Array.isArray(value)) return Object.freeze(value.map(freezeDeep))
    if (isPlainObject(value)) {
        const out = {}
        for (const key of Object.keys(value).sort()) out[key] = freezeDeep(value[key])
        return Object.freeze(out)
    }
    return value
}

function idForKey(id) {
    return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 ? `id-${id}` : String(id)
}

function system(kind) {
    return [EPOCH, kind, 'current']
}

function opKey(kind, id, suffix) {
    return suffix === undefined ? [EPOCH, kind, id] : [EPOCH, kind, id, suffix]
}

function validId(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= CAPACITY.maxIdLength
        && /^[A-Za-z0-9_-]+$/.test(id)
}

function validStake(stake) {
    return Number.isSafeInteger(stake) && stake > 0 && stake <= CAPACITY.maxStakeCents
}

function validGeneration(value) {
    return value === undefined || (Number.isSafeInteger(value) && value >= 0 && value <= 1000000)
}

function validateStartInput({ id, stake, generation }) {
    if (!validId(id)) throw Object.assign(new TypeError('invalid operation id'), { code: 'invalid-input', field: 'id' })
    if (!validStake(stake)) throw Object.assign(new TypeError('invalid stake'), { code: 'invalid-input', field: 'stake' })
    if (!validGeneration(generation)) throw Object.assign(new TypeError('invalid generation'), { code: 'invalid-input', field: 'generation' })
}

function validateFinishInput({ id, generation }) {
    if (!validId(id)) throw Object.assign(new TypeError('invalid operation id'), { code: 'invalid-input', field: 'id' })
    if (!validGeneration(generation)) throw Object.assign(new TypeError('invalid generation'), { code: 'invalid-input', field: 'generation' })
}

function isQuotaError(error) {
    const name = error?.name ?? ''
    return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED'
}

// Constructed before any freeze or debit so refusal witnesses are immutable
// at creation time. The actual reason is preserved verbatim; no collapsing
// capacity/admission into a fabricated rejection or generic code.
function immutableRefusal(reason, extra = {}) {
    return Object.freeze(notAdmitted({ ...extra, code: reason }))
}

// ---------------------------------------------------------------------------
// Closed result vocabulary (all frozen; no economic fields on refusals)
// ---------------------------------------------------------------------------

function ready(balance) {
    return freezeDeep({ kind: 'ready', code: 'bootstrap-complete', balance, sequence: 0, revision: 0 })
}

function committed({ milestone, id, stake, gross, balance, sequence, revision, replay = false }) {
    const value = milestone === 'accepted-start'
        ? { stake, gross, return: gross }
        : { stake, gross, return: gross, profit: gross - stake, balance }
    return freezeDeep({ kind: 'committed', milestone, id, value, sequence, revision, replay, delivery: 'pending' })
}

function rejected({ id, code, sequence, revision, replay = false }) {
    if (code !== 'insufficient-funds') throw new TypeError('bad reject code')
    return freezeDeep({ kind: 'rejected', id, code, sequence, revision, replay })
}

function notAdmitted({ code, field = null, observedRevision = null }) {
    if (!ADMISSION_CODES.has(code)) throw new TypeError('bad admission code')
    return freezeDeep({ kind: 'not-admitted', code, field, observedRevision })
}

function aborted({ id, code, phase, nativeError, completionObserved = false, completion = null }) {
    if (!ABORT_CODES.has(code)) throw new TypeError('bad abort code')
    // Provenance evidence is attached before freezing; a frozen result can
    // never be mutated later with Object.defineProperty. No abort completion
    // is claimed observed unless the native onabort witness supplied it.
    return freezeDeep({ kind: 'aborted', id, code, phase,
        completion: completion ?? { event: 'abort' }, completionObserved: Boolean(completionObserved),
        ...(nativeError ? { nativeError: { name: nativeError } } : {}) })
}

function unknown({ id = null, phase = 'execution', code = 'completion-unobserved' }) {
    return freezeDeep({ kind: 'unknown', id, phase, code })
}

// ---------------------------------------------------------------------------
// IndexedDB plumbing
// ---------------------------------------------------------------------------

function requestToPromise(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error || new Error('IDB request failed'))
    })
}

function transactionDone(tx) {
    return new Promise(resolve => {
        let firstRequestError = null
        // A request error is only evidence: it must not settle the transaction
        // before the native terminal event. Quota provenance is retained here
        // for `onabort`, but onerror itself is never a completion witness.
        tx.onerror = event => {
            const error = event?.target?.error ?? tx.error
            if (error && !firstRequestError) firstRequestError = error
        }
        tx.oncomplete = () => resolve({ completed: true, aborted: false, nativeComplete: true,
            completionObserved: true, event: 'complete', error: null })
        tx.onabort = () => resolve({ completed: false, aborted: true, nativeComplete: false,
            completionObserved: true, event: 'abort',
            error: tx.error ?? (firstRequestError?.name === 'AbortError' ? null : firstRequestError) })
    })
}

function factoryOf(factory) {
    const candidate = factory ?? globalThis.indexedDB
    if (!candidate || typeof candidate.open !== 'function') {
        throw Object.assign(new Error('IndexedDB unavailable'), { code: 'unavailable-storage' })
    }
    return candidate
}

function openDatabase(factory, { forWrite }) {
    return new Promise((resolve, reject) => {
        const request = factory.open(DB_NAME, DB_VERSION)
        let settled = false
        let timer = null
        // The handle this request actually delivered. Kept out of
        // `request.result` because that getter THROWS InvalidStateError while
        // the request is pending, which would escape the timeout callback.
        let delivered = null
        const closeDelivered = () => {
            const db = delivered
            delivered = null
            if (db && typeof db.close === 'function') {
                try { db.close() } catch { /* already closed */ }
            }
        }
        const fail = error => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            // A rejected open must not leave a usable connection behind: it
            // would hold the database name and stall the next open forever.
            closeDelivered()
            reject(error)
        }
        const succeed = () => {
            delivered = request.result
            if (settled) {
                // A handle delivered after the deadline or after `blocked`
                // still owns the name; close it rather than leak it.
                closeDelivered()
                return
            }
            settled = true
            clearTimeout(timer)
            const db = delivered
            delivered = null
            resolve(db)
        }
        timer = setTimeout(() => {
            fail(Object.assign(new Error(`database open did not settle within ${openTimeoutMs()}ms`), {
                code: 'unavailable-storage', opened: false,
            }))
        }, openTimeoutMs())
        request.onupgradeneeded = event => {
            // The request is live here, so taking its handle is legal.
            delivered = event.target.result
            // Bounding an open does not cancel it: Chromium can still deliver
            // upgradeneeded after the caller was told it failed. Committing an
            // empty schema then would silently destroy the next run's data, so
            // a late upgrade is rolled back and its handle released.
            if (settled) {
                try { event.target.transaction?.abort() } catch { /* already over */ }
                closeDelivered()
                return
            }
            // A fresh database has oldVersion 0; the event owns oldVersion,
            // never the open request. Any other version is never adopted.
            if (event.oldVersion !== 0) {
                const error = Object.assign(new Error('incompatible existing schema'), { code: 'incompatible' })
                try { event.target.transaction?.abort() } catch { /* already aborted */ }
                fail(error)
                return
            }
            try {
                delivered.createObjectStore(STORE, { keyPath: 'id' })
            } catch (error) {
                fail(error)
            }
        }
        request.onsuccess = succeed
        request.onerror = () => fail(request.error || new Error('database open failed'))
        request.onblocked = () => fail(Object.assign(new Error('database open blocked'), { code: 'unavailable-storage' }))
        void forWrite
    })
}

function classifyManifest(rows) {
    const find = kind => rows.find(row => Array.isArray(row?.id) && canonical(row.id) === canonical(system(kind))) ?? null
    const manifest = find('manifest')
    const wallet = find('wallet')
    const cursor = find('cursor')
    const admission = find('admission')
    return { manifest, wallet, cursor, admission, present: Boolean(manifest || wallet || cursor || admission) }
}

function validateManifest(manifest, wallet, cursor, admission) {
    if (!manifest || manifest.protocol !== PROTOCOL || manifest.epoch !== EPOCH || manifest.database !== DB_NAME
        || manifest.store !== STORE || canonical(manifest.payouts) !== canonical(PAYOUTS)
        || manifest.balanceCap !== CAPACITY.maxStakeCents || manifest.recordCap !== CAPACITY.maxRecords
        || manifest.byteCap !== CAPACITY.maxBytes || !Number.isSafeInteger(manifest.funding)
        || manifest.funding < 0 || !Number.isSafeInteger(manifest.sequence)
        || !Number.isSafeInteger(manifest.generation)) {
    }
    const cursorValid = cursor && Number.isInteger(cursor.value) && cursor.value >= 0 && cursor.value <= 2
    if (!wallet || !Number.isSafeInteger(wallet.balance) || !Number.isSafeInteger(wallet.revision)
        || !cursorValid || !admission || typeof admission.closed !== 'boolean') {
        throw Object.assign(new Error('missing or corrupt fixture state'), { code: 'incompatible' })
    }
}

// Verify the persisted economic image before any settlement or replay. Every
// required vector is checked independently: missing or divergent data is a
// not-admitted checkpoint-pending refusal, never a guessed result.
function verifyAcceptedImage({ rows, id, manifest, wallet, due, acceptedRow, reserve, debit }) {
    if (!manifest || !wallet || !due || !acceptedRow || !reserve || !debit) {
        throw Object.assign(new Error('missing retained acceptance data'), { code: 'missing' })
    }
    try { validateManifest(manifest, wallet, rows.find(r => Array.isArray(r?.id) && canonical(r.id) === canonical(system('cursor')))
        ?? null, rows.find(r => Array.isArray(r?.id) && canonical(r.id) === canonical(system('admission'))) ?? null) } catch (error) {
        throw error
    }
    const accepted = acceptedRow.accepted
    if (!accepted || accepted.id !== id || !Number.isSafeInteger(accepted.stake) || accepted.stake <= 0
        || !Number.isSafeInteger(accepted.gross) || accepted.gross < 0
        || (!Number.isSafeInteger(accepted.selection) || accepted.selection < 0 || accepted.selection > 2)
        || !Number.isSafeInteger(accepted.funding) || accepted.funding !== manifest.funding
        || canonical(due.id) !== canonical(opKey('due', id, 'finish'))
        || canonical(reserve.id) !== canonical(opKey('reserve', id))
        || canonical(debit.id) !== canonical(opKey('wallet-effect', id, 'debit'))) {
        throw Object.assign(new Error('retained acceptance vectors diverge'), { code: 'incompatible' })
    }
    if (due.state !== 'live' && due.state !== 'done') {
        throw Object.assign(new Error('retained due state invalid'), { code: 'checkpoint-pending' })
    }
    // Per-bundle debit/reserve vectors are immutable. The due's sequence
    // advances only at settlement, so a settled due carries the settlement
    // sequence while a live due still carries the acceptance sequence.
    if (reserve.cents !== accepted.stake || debit.cents !== -accepted.stake
        || accepted.balanceBefore - accepted.stake !== accepted.balanceAfter
        || accepted.revision !== debit.revision) {
        throw Object.assign(new Error('debit/reserve/ledger divergence'), { code: 'incompatible' })
    }
    // Coherent current due/final: either the debit is still outstanding, or
    // a matching return effect and final row closed the obligation.
    const credited = rows.find(r => Array.isArray(r?.id)
        && canonical(r.id) === canonical(opKey('wallet-effect', id, 'return')))
    const finalRow = rows.find(r => Array.isArray(r?.id)
        && canonical(r.id) === canonical(opKey('final', id, 'settled')))
    const settled = due.state === 'done'
    if (settled !== Boolean(finalRow)) {
        throw Object.assign(new Error('due/final divergence'), { code: 'checkpoint-pending' })
    }
    // The due's sequence advances only at settlement: a live due keeps the
    // acceptance sequence; a settled due carries the settlement sequence,
    // which must agree with its final row.
    if (settled && (!Number.isSafeInteger(due.sequence) || due.sequence <= accepted.sequence
        || due.sequence !== finalRow?.sequence)) {
        throw Object.assign(new Error('settled due sequence divergence'), { code: 'incompatible' })
    }
    if (!settled && due.sequence !== accepted.sequence) {
        throw Object.assign(new Error('live due sequence divergence'), { code: 'incompatible' })
    }
    if (settled && accepted.gross !== 0 && credited?.cents !== accepted.gross) {
        throw Object.assign(new Error('return effect divergence'), { code: 'incompatible' })
    }
    if (settled && accepted.gross === 0 && credited) {
        throw Object.assign(new Error('zero payout return effect'), { code: 'incompatible' })
    }
    // A final row records the wallet balance at its settlement sequence,
    // which includes effects from any other bundle settled up to that point.
    // Reconstruct it from the immutable funding anchor and effects whose
    // sequence does not exceed the final row's sequence.
    if (settled) {
        const settledBalance = manifest.funding + rows.reduce((sum, r) => sum + (Array.isArray(r?.id) && r.id[1] === 'wallet-effect' && Number.isSafeInteger(r.cents) && Number.isSafeInteger(r.sequence) && r.sequence <= finalRow.sequence ? r.cents : 0), 0)
        if (finalRow?.result?.value?.balance !== settledBalance) {
            throw Object.assign(new Error('final settled balance divergence'), { code: 'incompatible' })
        }
    }
    // The immutable bootstrap funding signature is the single ledger anchor.
    // Every debit and return is a signed effect row, so the current balance
    // must equal funding plus the complete effect sum, regardless of how
    // many other bundles have settled. No min/max inference is involved.
    const ledgerBalance = manifest.funding + rows.reduce((sum, r) => sum + (Array.isArray(r?.id) && r.id[1] === 'wallet-effect' && Number.isSafeInteger(r.cents) ? r.cents : 0), 0)
    if (wallet.balance !== ledgerBalance) {
        throw Object.assign(new Error('current ledger balance divergence'), { code: 'incompatible' })
    }
    if (!Number.isSafeInteger(accepted.sequence) || accepted.sequence > manifest.sequence
        || !Number.isSafeInteger(accepted.revision) || accepted.revision > wallet.revision) {
        throw Object.assign(new Error('current due/final sequence or revision divergence'), { code: 'incompatible' })
    }
    return accepted
}

// One order-independent row image: both snapshots are cloned and sorted by
// canonical id before comparison, regardless of the IDB key order in which
// they were read.
function normalizedRows(rows) {
    if (!Array.isArray(rows)) return null
    return transportRows(rows).sort((a, b) => canonical(a?.id).localeCompare(canonical(b?.id)))
}

// Quota cuts must have no economic effect: the aborted transaction never
// reaches a native complete and all retained rows remain byte-identical.
function quotaHadNoEffect(before, after, completion, result) {
    return result?.kind === 'aborted' && result?.code === 'quota' && completion?.event === 'abort'
        && Array.isArray(before) && Array.isArray(after) && !before.some(isQuotaFiller) && !after.some(isQuotaFiller)
        && canonical(normalizedRows(before)) === canonical(normalizedRows(after))
}

// Readonly, single-scope preflight. No writable handle is opened for an
// incompatible schema/version or an open-only (absent/incomplete shell) case.
export async function preflight(factory, { allowAbsent = false } = {}) {
    const idb = factoryOf(factory)
    const db = await openDatabase(idb, { forWrite: false })
    try {
        const tx = db.transaction([STORE], 'readonly')
        const done = transactionDone(tx)
        const rows = await requestToPromise(tx.objectStore(STORE).getAll())
        const completion = await done
        if (completion.aborted) {
            throw Object.assign(new Error('preflight snapshot transaction aborted', { cause: completion.error ?? undefined }), {
                aborted: true, completion, completionObserved: true,
            })
        }
        const state = classify(transportRows(rows))
        if (!state.present) return { status: allowAbsent ? 'absent' : 'uninitialized', rows: state.rows, state }
        try {
            validateManifest(state.manifest, state.wallet, state.cursor, state.admission)
            return { status: 'ready', rows: state.rows, state }
        } catch (error) {
            return { status: error?.code === 'incompatible' ? 'incompatible' : 'uninitialized', rows: state.rows, state, error }
        }
    } finally {
        db.close()
    }
}

function classify(rows) {
    const manifest = rows.find(row => Array.isArray(row?.id) && canonical(row.id) === canonical(system('manifest'))) ?? null
    const wallet = rows.find(row => Array.isArray(row?.id) && canonical(row.id) === canonical(system('wallet'))) ?? null
    const cursor = rows.find(row => Array.isArray(row?.id) && canonical(row.id) === canonical(system('cursor'))) ?? null
    const admission = rows.find(row => Array.isArray(row?.id) && canonical(row.id) === canonical(system('admission'))) ?? null
    return { manifest, wallet, cursor, admission, present: Boolean(manifest || wallet || cursor || admission), rows }
}

function encodedBytes(rows) {
    return rows.reduce((sum, row) => sum + canonical(row).length + CAPACITY.bytesPerRecordHeadroom, 0)
}

// ---------------------------------------------------------------------------
// Fixture handle: owns one native IDB connection; all clients share it.
// ---------------------------------------------------------------------------

export class Fixture {
    constructor(factory, onWitness = () => {}) {
        this.factory = factoryOf(factory)
        this.onWitness = typeof onWitness === 'function' ? onWitness : () => {}
        this.db = null
        this.generation = 0
        // Monotonic LOCAL session counter, used only to fence in-flight
        // operations. It is never assigned from persisted state: the durable
        // `generation` can be written back by an older in-flight closeAdmission
        // and would then move backwards past a newer local close().
        this.session = 0
        this.mode = 'normal'
        this.writerSessionId = 'session-0'
        this.pendingFault = null
        // One in-flight open shared by every caller. Without this, an
        // abandoned open (a bounded snapshot read that lost its race, or a
        // second setup) issues a SECOND factory.open while the first still
        // holds the connection; Chromium then queues the second with no
        // success, error or blocked event. The native run is that exact
        // stall; the fake adapter hides it because it closes the handle on
        // abort instead of queueing.
        this.pendingOpen = null
    }

    async open() {
        if (this.db) return this.db
        // An operation that began before a close() must not resume as a writer.
        // Capture the local session and re-check it after the await: a close
        // during the pending open advances it, so this open is superseded.
        const session = this.session
        let entry = this.pendingOpen
        if (!entry) {
            entry = { waiters: 0 }
            const current = entry
            current.promise = openDatabase(this.factory, { forWrite: true })
            // Clear the slot on settle so a later open still opens. The
            // rejected branch must not raise here: joiners observe it below.
            const clear = () => { if (this.pendingOpen === current) this.pendingOpen = null }
            current.promise.then(clear, clear)
            this.pendingOpen = current
        }
        entry.waiters += 1
        // Counted once per caller: the stale path releases before throwing and
        // the finally then finds the flag already cleared.
        let counted = true
        const release = () => { if (counted) { counted = false; entry.waiters -= 1 } }
        try {
            const db = await entry.promise
            if (session !== this.session) {
                release()
                // Every caller that could adopt this handle is gone, so no one
                // will install it. Close it instead of leaking a connection
                // that holds the database name.
                if (entry.waiters === 0 && !this.db) {
                    try { db.close() } catch { /* already closed */ }
                }
                throw Object.assign(new Error('connection superseded by close()'), {
                    aborted: true, code: 'stale-writer', completionObserved: false,
                })
            }
            // A joiner can arrive after another caller installed the handle.
            // Adopt it instead of overwriting, so the single live connection is
            // never replaced by a second one and leaked.
            if (!this.db) this.db = db
            // A newly opened connection is a new writer session. `mode` is
            // per-handle state set by close(); without this reset a fixture
            // that was ever closed (including by the bootstrap fault) would
            // stay gate-closed forever, and its durable admission row could
            // never be honoured again. Durable closure is enforced separately
            // by `admission.closed`, which this does not touch.
            this.mode = 'normal'
            return this.db
        } finally {
            release()
        }
    }

    close() {
        this.generation += 1
        this.session += 1
        this.mode = 'recovery-only'
        if (this.db) {
            try { this.db.close() } catch { /* already closed */ }
            this.db = null
        }
    }

    async relaunch() {
        this.close()
        await this.open()
    }

    async readAll() {
        const db = await this.open()
        const tx = db.transaction([STORE], 'readonly')
        // Attach the terminal handler BEFORE issuing the request. A native
        // `complete` can fire in the same task as the request's success
        // dispatch; attaching afterwards would miss it and wait forever.
        const done = transactionDone(tx)
        const rows = transportRows(await requestToPromise(tx.objectStore(STORE).getAll()))
        // A read that did not commit is not a snapshot. Returning rows here
        // would report state from a transaction that never completed.
        const completion = await done
        if (completion.aborted) {
            throw Object.assign(new Error('readonly snapshot transaction aborted', { cause: completion.error ?? undefined }), {
                aborted: true, completion, completionObserved: true,
            })
        }
        rows.sort((a, b) => canonical(a.id).localeCompare(canonical(b.id)))
        return rows
    }

    async snapshot() {
        const rows = await this.readAll()
        const state = classify(rows)
        const healthy = state.status !== 'incompatible' && state.manifest && state.wallet && state.cursor && state.admission
        try {
            if (healthy) validateManifest(state.manifest, state.wallet, state.cursor, state.admission)
        } catch (error) {
            return { status: 'incompatible', rows, error: describeError(error) }
        }
        if (!healthy || !state.wallet) return { status: state.present ? 'uninitialized' : 'absent', rows }
        return {
            status: 'ready',
            rows,
            state: [state.wallet.balance, state.manifest.sequence, state.wallet.revision, state.cursor.value],
        }
    }

    // One strict readwrite transaction. The metadata key is always in scope,
    // and the complete/abort events settle the transaction before any result
    // is returned. `fn` may only issue IDB requests and pure local work.
    async strict(fn, { fault, strict: readThrough = false } = {}) {
        const db = await this.open()
        const tx = db.transaction([STORE], 'readwrite', { durability: 'strict' })
        const done = transactionDone(tx)
        done.catch(() => {})
        let value
        let workError = null
        try {
            // Keep the transaction alive only through IDB request waits and
            // pure local work; never let the completion promise replace the
            // value computed by the transaction body.
            value = await Promise.resolve(fn(tx, fault))
        } catch (error) {
            workError = error
            try { tx.abort() } catch { /* already settled */ }
        }
        const completion = await done
        if (completion.aborted) {
            const abortWitness = { event: 'abort', completionObserved: true, error: completion.error }
            if (workError) {
                // The native error (e.g. a real QuotaExceededError retained
                // from onerror) must remain discoverable by mapFailure(),
                // which checks error/cause/error.error for provenance.
                if (!workError.cause && completion.error && workError !== completion.error) {
                    try { workError.cause = completion.error } catch { /* frozen work error */ }
                }
                throw Object.assign(workError, { completion: abortWitness, completionObserved: true })
            }
            const error = Object.assign(new Error('IDB transaction aborted', { cause: completion.error ?? undefined }), {
                aborted: true, nativeAbort: true, completion: abortWitness, completionObserved: true,
            })
            throw error
        }
        if (workError) throw Object.assign(workError, { completion: { event: 'abort' } })
        return { value, completion: { ...completion, event: 'complete', durability: tx.durability ?? 'strict' } }
    }

    // Bootstrap only when the database is absent. An incomplete shell is a
    // different input: retained, never adopted or overwritten.
    async setup(input = {}) {
        const balance = Number.isSafeInteger(input.balance) ? input.balance : 101
        if (!Number.isSafeInteger(balance) || balance < 0 || balance > CAPACITY.maxStakeCents) {
            return { result: notAdmitted({ code: 'invalid-input', field: 'balance' }) }
        }
        if (input.fault === 'abort-after-put') {
            // Test-only: abort the versionchange transaction itself after a
            // successful funding put, proving schema/state rollback together.
            const outcome = await this.openBootstrapFault(balance)
            switch (outcome.event) {
                case 'abort':
                    // Only a successful funding put plus our own abort request
                    // reaches this label; the helper refuses to certify any
                    // other transaction abort as this fault.
                    return { result: aborted({ id: null, code: 'explicit-abort', phase: 'bootstrap',
                        completionObserved: true }), completion: { event: 'abort', completionObserved: true } }
                case 'exists':
                    // An already-versioned database never fires upgradeneeded,
                    // so there is no versionchange transaction to abort. Refuse
                    // it as the same "existing shell" input the normal path
                    // refuses, instead of claiming an abort that never happened.
                    return { result: notAdmitted({ code: 'incompatible', field: 'exists' }) }
                case 'incompatible-schema':
                    return { result: notAdmitted({ code: 'incompatible', field: 'version' }) }
                case 'blocked':
                    return { result: notAdmitted({ code: 'unavailable-storage', field: 'blocked' }) }
                default:
                    // open-error, put-error, unexpected complete, unobserved
                    // terminal or deadline: no abort of the requested fault was
                    // witnessed, so none may be reported.
                    return { result: unknown({ phase: 'bootstrap', code: outcome.event }) }
            }
        }
        const { value: result } = await this.strict(async tx => {
            const store = tx.objectStore(STORE)
            const existing = await requestToPromise(store.get(system('manifest')))
            if (existing) {
                return notAdmitted({ code: 'incompatible', field: 'exists' })
            }
            const shellCheck = await requestToPromise(store.getAll())
            if (shellCheck.length !== 0) {
                return notAdmitted({ code: 'incompatible', field: 'shell' })
            }
            // Immutable bootstrap funding signature: the economic ledger
            // anchor for every later accepted image and replay check.
            store.put({ id: system('manifest'), protocol: PROTOCOL, epoch: EPOCH, database: DB_NAME, store: STORE,
                payouts: [...PAYOUTS], balanceCap: CAPACITY.maxStakeCents, recordCap: CAPACITY.maxRecords,
                byteCap: CAPACITY.maxBytes, funding: balance, sequence: 0, generation: 0 })
            store.put({ id: system('wallet'), balance, revision: 0 })
            store.put({ id: system('cursor'), value: 0 })
            store.put({ id: system('admission'), closed: false, generation: 0 })
            return ready(balance)
        })
        return { result }
    }

    // Test-only bootstrap abort in the versionchange transaction.
    // put first; the abort is issued only from put.onsuccess.
    //
    // Every path must settle, and the outcome must distinguish WHAT happened.
    // Three hazards drove this shape:
    //   1. An EXISTING database at the current version fires only `success`,
    //      with no upgradeneeded and no transaction. Attaching no `onsuccess`
    //      handler there is an unbounded wait, not a slow path.
    //   2. A transaction abort does not by itself prove the requested post-put
    //      fault ran: a failed funding put aborts the upgrade too, without ever
    //      reaching put.onsuccess. Only a successful put followed by our own
    //      abort request may be certified as the explicit fault.
    //   3. A `success` can arrive after the deadline. That handle must still be
    //      closed, or the database stays blocked for every later open.
    async openBootstrapFault(balance) {
        this.close()
        return new Promise(resolve => {
            const request = this.factory.open(DB_NAME, DB_VERSION)
            let settled = false
            let timer = null
            // The connection this request creates is ours alone. It must be
            // closed on EVERY exit path, or it keeps holding the database name
            // and the next open queues behind it forever with no event. The
            // native run stalled exactly here after a certified abort.
            // Never read `request.result` below: the getter throws while the
            // request is pending, which would escape the timeout callback.
            let owned = null
            let terminalAttached = false
            let putSucceeded = false
            let abortRequested = false
            let schemaRejected = false
            // Two DIFFERENT terminal facts are needed before an explicit abort
            // may be certified: the versionchange transaction's own abort, and
            // the open request's terminal error (`AbortError`). Chromium fires
            // the transaction abort first and the request error after it, so
            // settling on the transaction event alone released the handle while
            // the open request was still pending: the same-document readback
            // opened ahead of that error and every later open queued behind it
            // with no event (the recorded owner-04 stall).
            let txTerminal = null
            let openErrorSeen = false
            let openError = null
            const releaseOwned = () => {
                const handle = owned
                owned = null
                if (handle && typeof handle.close === 'function') {
                    try { handle.close() } catch { /* already closed */ }
                }
            }
            const settle = event => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                releaseOwned()
                resolve({ event })
            }
            // Only reachable once the open request's terminal has been observed.
            // A funded, requested abort with any other request error is
            // unproven, never certified and never relabelled put-error.
            const terminalVerdict = () => {
                if (schemaRejected) return 'incompatible-schema'
                if (txTerminal === 'complete') return 'complete'
                if (txTerminal !== 'abort') return 'unobserved'
                if (putSucceeded && abortRequested) {
                    return openError?.name === 'AbortError' ? 'abort' : 'unobserved'
                }
                return 'put-error'
            }
            const maybeSettleTerminal = () => {
                if (txTerminal && openErrorSeen) settle(terminalVerdict())
            }
            const attachTerminal = () => {
                if (terminalAttached) return true
                let transaction
                try { transaction = request.transaction } catch { return false }
                if (!transaction || typeof transaction.addEventListener !== 'function') return false
                terminalAttached = true
                transaction.addEventListener('abort', () => {
                    txTerminal = 'abort'
                    maybeSettleTerminal()
                }, { once: true })
                transaction.addEventListener('complete', () => {
                    txTerminal = 'complete'
                    settle('complete')
                }, { once: true })
                return true
            }
            // Existing database at DB_VERSION: no upgradeneeded, no transaction.
            // A handle delivered after the deadline still owns the name, so it
            // is released rather than dropped.
            request.onsuccess = () => {
                owned = request.result
                if (settled) { releaseOwned(); return }
                settle('exists')
            }
            request.onupgradeneeded = event => {
                owned = event.target.result
                // A bounded open is not cancelled. A late upgrade must not
                // write the funding record after the caller was told it
                // failed: roll it back and release the handle it delivered.
                if (settled) {
                    try { event.target.transaction?.abort() } catch { /* already over */ }
                    releaseOwned()
                    return
                }
                const terminalReady = attachTerminal()
                if (event.oldVersion !== 0) {
                    schemaRejected = true
                    try { request.transaction.abort() } catch { /* already aborted */ }
                    if (!terminalReady) settle('incompatible-schema')
                    return
                }
                const store = owned.createObjectStore(STORE, { keyPath: 'id' })
                const put = store.put({ id: system('wallet'), balance, revision: 0 })
                put.onsuccess = () => {
                    putSucceeded = true
                    // Latch the abort ONLY after the request actually returns.
                    // Setting it first would let a throwing adapter that later
                    // delivers an unrelated abort be certified as our fault.
                    try {
                        request.transaction.abort()
                        abortRequested = true
                    } catch { /* the request was refused; not our abort */ }
                    if (!terminalReady && !attachTerminal()) settle('unobserved')
                }
                // Do not cancel the error: the native transaction aborts and the
                // request terminal below reports the verdict. Settle early only
                // if nothing else can.
                put.onerror = () => { if (!terminalReady && !attachTerminal()) settle('put-error') }
            }
            // The open request's terminal error is retained rather than settled
            // on directly: the abort verdict needs the transaction event too.
            request.onerror = () => {
                openError = request.error ?? null
                openErrorSeen = true
                if (terminalAttached) maybeSettleTerminal()
                else settle('open-error')
            }
            request.onblocked = () => settle('blocked')
            timer = setTimeout(() => settle('timeout'), bootstrapTimeoutMs())
        }).then(outcome => {
            // Do NOT assign this.db = null here: a concurrent open() may have
            // installed a connection that this helper never owned. The helper
            // owns only the request's own handle, which it closes itself.
            return outcome
        })
    }

    async accept(input = {}) {
        const id = input.id ?? input.operationId ?? 'id-0'
        const stake = input.stake ?? 25
        const generation = input.generation
        try { validateStartInput({ id, stake, generation }) } catch (error) {
            return { result: immutableRefusal(ADMISSION_REASON.invalidInput, { field: error.field ?? 'input' }) }
        }
        const fault = input.fault ?? this.pendingFault
        this.pendingFault = null
        // The operation's own session generation. A close()/relaunch() while
        // this call is in flight must fence it even though IndexedDB lets an
        // already-created transaction run to completion.
        const sessionGeneration = this.session
        let beforeRows = null
        try {
            const { value: result, completion } = await this.strict(async (tx, activeFault) => {
                const store = tx.objectStore(STORE)
                const rows = transportRows(await requestToPromise(store.getAll()))
                beforeRows = rows
                if (sessionGeneration !== this.session) {
                    return immutableRefusal(ADMISSION_REASON.staleWriter, { field: 'session' })
                }
                // Exact replay only with retained data that still proves the
                // original committed economic image.
                const prior = await requestToPromise(store.get(opKey('intent', id)))
                if (prior) {
                    if (prior.accepted?.stake !== stake) {
                        return immutableRefusal(ADMISSION_REASON.idConflict, { field: 'stake' })
                    }
                    try {
                        const accepted = verifyAcceptedImage({ rows, id,
                            manifest: await requestToPromise(store.get(system('manifest'))),
                            wallet: await requestToPromise(store.get(system('wallet'))),
                            due: await requestToPromise(store.get(opKey('due', id, 'finish'))),
                            acceptedRow: await requestToPromise(store.get(opKey('round', id))),
                            reserve: await requestToPromise(store.get(opKey('reserve', id))),
                            debit: await requestToPromise(store.get(opKey('wallet-effect', id, 'debit'))) })
                        if (accepted.stake !== prior.accepted.stake || accepted.gross !== prior.accepted.gross) {
                            return immutableRefusal(ADMISSION_REASON.incompatible, { field: 'retained-image' })
                        }
                        // Last await in this branch: re-fence before replaying
                        // a committed image captured by a now-superseded session.
                        if (sessionGeneration !== this.session) {
                            return immutableRefusal(ADMISSION_REASON.staleWriter, { field: 'session' })
                        }
                        return Object.freeze({ ...clone(prior.result), replay: true })
                    } catch (error) {
                        return immutableRefusal(error?.code ?? 'checkpoint-pending', { field: 'retained-image' })
                    }
                }
                const rejectedPrior = await requestToPromise(store.get(opKey('request', id)))
                if (sessionGeneration !== this.session) {
                    return immutableRefusal(ADMISSION_REASON.staleWriter, { field: 'session' })
                }
                if (rejectedPrior) {
                    if (rejectedPrior.stake !== stake) {
                        return immutableRefusal(ADMISSION_REASON.idConflict, { field: 'stake' })
                    }
                    if (!Number.isSafeInteger(rejectedPrior.sequence) || !Number.isSafeInteger(rejectedPrior.revision)
                        || rejectedPrior.result?.kind !== 'rejected') {
                        return immutableRefusal(ADMISSION_REASON.checkpointPending, { field: 'rejection' })
                    }
                    return Object.freeze({ ...clone(rejectedPrior.result), replay: true })
                }
                const [manifest, wallet, cursor, admission] = await Promise.all([
                    requestToPromise(store.get(system('manifest'))),
                    requestToPromise(store.get(system('wallet'))),
                    requestToPromise(store.get(system('cursor'))),
                    requestToPromise(store.get(system('admission'))),
                ])
                // Last await before any decision or write: the session must
                // still be the one that started this operation.
                if (sessionGeneration !== this.session) {
                    return immutableRefusal(ADMISSION_REASON.staleWriter, { field: 'session' })
                }
                try { validateManifest(manifest, wallet, cursor, admission) } catch (error) {
                    return immutableRefusal(error?.code ?? 'missing')
                }
                // Persisted effective generation is authoritative: a stale
                // once-valid writer cannot mutate any state.
                const effectiveGeneration = manifest.generation
                if (generation !== undefined && generation !== effectiveGeneration) {
                    return immutableRefusal(ADMISSION_REASON.staleWriter, { field: 'generation', observedRevision: wallet.revision })
                }
                if (this.mode === 'recovery-only' || admission.closed || effectiveGeneration !== admission.generation) {
                    return immutableRefusal(ADMISSION_REASON.gateClosed, { field: 'mode', observedRevision: wallet.revision })
                }
                // A persisted test payload is not a normal authority image. The
                // bounded receipt projection must never turn it into cheap capacity.
                if (rows.some(isQuotaFiller)) {
                    return immutableRefusal(ADMISSION_REASON.capacity, { field: 'records', observedRevision: wallet.revision })
                }
                const acceptedCount = new Set(rows.filter(row => Array.isArray(row.id) && row.id[1] === 'due')
                    .map(row => row.id[2])).size
                const rejectionCount = rows.filter(row => Array.isArray(row.id) && row.id[1] === 'request').length
                if (acceptedCount >= CAPACITY.maxAcceptedBundles || rejectionCount >= CAPACITY.maxRejections
                    || rows.length + 11 > CAPACITY.maxRecords
                    || encodedBytes(rows) + 11 * CAPACITY.bytesPerRecordHeadroom > CAPACITY.maxBytes) {
                    // Flattened to one public not-admitted envelope; the
                    // actual `capacity` reason is preserved as code.
                    return immutableRefusal(ADMISSION_REASON.capacity, { field: 'records', observedRevision: wallet.revision })
                }
                const cursorIndex = cursor.value === 0 ? 0 : 1
                const gross = PAYOUTS[cursorIndex]
                const nextCursor = Math.min(2, cursor.value + 1)
                const sequence = manifest.sequence + 1
                const revision = wallet.revision + 1
                if (stake > wallet.balance) {
                    // Committed no-effect rejection: advances only sequence,
                    // reserves no capacity and no funds.
                    const result = rejected({ id, code: 'insufficient-funds', sequence, revision: wallet.revision })
                    store.put({ id: opKey('request', id), result: clone(result), sequence, revision: wallet.revision,
                        stake, kind: 'rejection' })
                    store.put({ id: system('manifest'), ...clone(manifest), sequence })
                    return result
                }
                const result = committed({ milestone: 'accepted-start', id, stake, gross,
                    balance: wallet.balance - stake, sequence, revision })
                const accepted = {
                    id, kind: 'intent', stake, gross, selection: clone(nextCursor), funding: manifest.funding,
                    balanceBefore: wallet.balance, balanceAfter: wallet.balance - stake,
                    sequence, revision,
                }
                // Exact four-slot due key. All slots are written in this one
                // transaction so no partial due chain can ever be observed.
                for (const slot of DUE_KEY_SLOTS) {
                    store.put({ id: opKey('due', id, slot), accepted: clone(accepted),
                        state: slot === 'finish' ? 'live' : 'reserved', sequence })
                }
                store.put({ id: opKey('intent', id), result: clone(result), accepted: clone(accepted), sequence, revision })
                store.put({ id: opKey('round', id), accepted: clone(accepted), sequence, revision })
                store.put({ id: opKey('reserve', id), cents: stake, state: 'held', sequence })
                store.put({ id: opKey('wallet-effect', id, 'debit'), cents: -stake, sequence, revision })
                store.put({ id: opKey('receipt', id), result: clone(result), sequence, revision, delivery: 'pending' })
                store.put({ id: system('wallet'), balance: accepted.balanceAfter, revision })
                store.put({ id: system('cursor'), value: nextCursor })
                store.put({ id: system('manifest'), ...clone(manifest), sequence })
                if (activeFault === 'quota') {
                    // Real native constraint aborts the transaction; no
                    // synthetic QuotaExceededError is ever fabricated. Typed,
                    // incompressible bytes keep the abort real; the key is
                    // test-only and must never survive the abort.
                    store.put({ id: opKey('quota-filler', id), payload: quotaFiller() })
                }
                if (activeFault === 'abort-after-put') {
                    // Fault only after a real IDB put has succeeded; the
                    // native abort event, not the throw, settles the tx.
                    await requestToPromise(store.put({ id: opKey('abort-probe', id), state: 'pre-abort' }))
                    const error = new Error('test-only abort after put')
                    error.explicitAbort = true
                    error.aborted = true
                    throw error
                }
                return result
            }, { fault })
            if (fault === 'hold-after-complete') {
                this.onWitness({ type: 'native-complete', step: 'start', id, completion })
                // Hold caller pending until process kill/relaunch; the commit
                // is already durable under native complete.
                await new Promise(() => {})
            }
            return { result, completion }
        } catch (error) {
            const mapped = this.mapFailure(error, id, 'start')
            if (mapped.kind === 'aborted' && mapped.code === 'quota') {
                // A fresh observed post-state is mandatory; falling back to
                // the pre-transaction copy would hide an unreadable image.
                const after = await this.readAll().catch(() => null)
                if (!quotaHadNoEffect(beforeRows, after, { event: 'abort' }, mapped)) {
                    return { result: unknown({ id, phase: 'start', code: 'completion-unobserved' }) }
                }
                return { result: mapped, completion: { event: 'abort' } }
            }
            const observed = error?.completionObserved === true && error?.completion?.event === 'abort'
            return { result: mapped, ...(observed ? { completion: error.completion } : {}) }
        }
    }

    async finish(input = {}) {
        const id = input.id ?? input.operationId
        const generation = input.generation
        try { validateFinishInput({ id, generation }) } catch (error) {
            return { result: immutableRefusal(ADMISSION_REASON.invalidInput, { field: error.field ?? 'input' }) }
        }
        const fault = input.fault ?? this.pendingFault
        this.pendingFault = null
        // Same session fence as accept(): a close()/relaunch() during this call
        // must not let a pre-close transaction settle anything.
        const sessionGeneration = this.session
        let beforeRows = null
        try {
            const { value: result, completion } = await this.strict(async (tx, activeFault) => {
                const store = tx.objectStore(STORE)
                const rows = transportRows(await requestToPromise(store.getAll()))
                beforeRows = rows
                if (sessionGeneration !== this.session) {
                    return immutableRefusal(ADMISSION_REASON.staleWriter, { field: 'session' })
                }
                const find = key => rows.find(r => Array.isArray(r?.id) && canonical(r.id) === canonical(key)) ?? null
                const manifest = find(system('manifest'))
                const wallet = find(system('wallet'))
                // Verify retained metadata and the exact economic image before
                // any replay or settlement; absent/corrupt data is refused.
                try { validateManifest(manifest, wallet, find(system('cursor')), find(system('admission'))) } catch (error) {
                    return immutableRefusal(error?.code ?? 'missing')
                }
                const prior = find(opKey('final', id, 'settled'))
                if (prior) {
                    const dueFinal = find(opKey('due', id, 'finish'))
                    if (!prior.result || prior.result.kind !== 'committed'
                        || prior.result.milestone !== 'settled-result'
                        || !dueFinal || dueFinal.state !== 'done') {
                        return immutableRefusal(ADMISSION_REASON.checkpointPending, { field: 'id', observedRevision: wallet.revision })
                    }
                    return Object.freeze({ ...clone(prior.result), replay: true, delivery: prior.delivery ?? 'pending' })
                }
                // Persisted effective generation is authoritative; a stale
                // once-valid writer that observed a prior generation cannot
                // mutate the now-closed (or advanced) state.
                if (generation !== undefined && generation !== manifest.generation) {
                    return immutableRefusal(ADMISSION_REASON.staleWriter, { field: 'generation', observedRevision: wallet.revision })
                }
                const due = find(opKey('due', id, 'finish'))
                const acceptedRow = find(opKey('round', id))
                let accepted
                try {
                    accepted = verifyAcceptedImage({ rows, id, manifest, wallet, due, acceptedRow,
                        reserve: find(opKey('reserve', id)),
                        debit: find(opKey('wallet-effect', id, 'debit')) })
                } catch (error) {
                    return immutableRefusal(error?.code ?? 'checkpoint-pending', { field: 'id', observedRevision: wallet.revision })
                }
                if (due.state !== 'live') {
                    return immutableRefusal(ADMISSION_REASON.checkpointPending, { field: 'id', observedRevision: wallet.revision })
                }
                // No repeated affordability check: this obligation was already
                // funded when accepted, even when the balance is now zero.
                const balance = wallet.balance + accepted.gross
                const sequence = manifest.sequence + 1
                const revision = wallet.revision + 1
                const result = committed({ milestone: 'settled-result', id, stake: accepted.stake,
                    gross: accepted.gross, balance, sequence, revision })
                store.put({ id: opKey('due', id, 'finish'), ...clone(due), state: 'done', sequence })
                store.put({ id: opKey('reserve', id), cents: accepted.stake, state: 'released', sequence })
                if (accepted.gross !== 0) {
                    store.put({ id: opKey('wallet-effect', id, 'return'), cents: accepted.gross, sequence, revision })
                }
                store.put({ id: opKey('final', id, 'settled'), result: clone(result), sequence, revision, delivery: 'pending' })
                store.put({ id: opKey('receipt', id), result: clone(result), sequence, revision, delivery: 'pending' })
                store.put({ id: system('wallet'), balance, revision })
                store.put({ id: system('manifest'), ...clone(manifest), sequence })
                if (activeFault === 'quota') {
                    // Test-only real quota cut: native storage constraint must
                    // abort the transaction; never fabricate QuotaExceededError.
                    // A fresh typed payload per leg keeps the abort real.
                    store.put({ id: opKey('quota-filler', id, 'finish'), payload: quotaFiller() })
                }
                if (activeFault === 'abort-after-put') {
                    // Fault only after a real IDB put has succeeded; the
                    // native abort event, not the throw, settles the tx.
                    await requestToPromise(store.put({ id: opKey('abort-probe', id, 'finish'), state: 'pre-abort' }))
                    const error = new Error('test-only abort after put')
                    error.explicitAbort = true
                    error.aborted = true
                    throw error
                }
                return result
            }, { fault })
            if (fault === 'hold-after-complete') {
                this.onWitness({ type: 'native-complete', step: 'finish', id, completion })
                await new Promise(() => {})
            }
            return { result, completion }
        } catch (error) {
            const mapped = this.mapFailure(error, id, 'finish')
            if (mapped.kind === 'aborted' && mapped.code === 'quota') {
                // A fresh observed post-state is mandatory; falling back to
                // the pre-transaction copy would hide an unreadable image.
                const after = await this.readAll().catch(() => null)
                if (!quotaHadNoEffect(beforeRows, after, { event: 'abort' }, mapped)) {
                    return { result: unknown({ id, phase: 'finish', code: 'completion-unobserved' }) }
                }
                return { result: mapped, completion: { event: 'abort' } }
            }
            const observed = error?.completionObserved === true && error?.completion?.event === 'abort'
            return { result: mapped, ...(observed ? { completion: error.completion } : {}) }
        }
    }

    // Admission closes inside the same strict overlapping transaction that
    // owns all economic writes. The effective generation is persisted in both
    // manifest and admission rows, so a stale once-valid writer is rejected
    // even after a reopen; a funded live due remains recoverable.
    async closeAdmission() {
        const { value } = await this.strict(async tx => {
            const store = tx.objectStore(STORE)
            const [admission, manifest] = await Promise.all([
                requestToPromise(store.get(system('admission'))),
                requestToPromise(store.get(system('manifest'))),
            ])
            const effectiveGeneration = Math.max(manifest?.generation ?? 0, admission?.generation ?? 0) + 1
            const next = { ...clone(admission ?? {}), closed: true, generation: effectiveGeneration }
            store.put(next)
            if (manifest) store.put({ ...clone(manifest), generation: effectiveGeneration })
            return { closed: true, generation: effectiveGeneration }
        }, { strict: true })
        // Advance the LOCAL session fence so in-flight operations are
        // superseded; never adopt the persisted generation as the local
        // counter, or an older in-flight close could move it backwards.
        this.session += 1
        this.generation = value.generation
        this.mode = 'recovery-only'
        return value
    }

    async recover(input = {}) {
        const id = input.id ?? input.operationId
        try { validateFinishInput({ id, generation: input.generation }) } catch (error) {
            return { result: immutableRefusal(ADMISSION_REASON.invalidInput, { field: error.field ?? 'input' }) }
        }
        const rows = await this.readAll()
        const find = key => rows.find(row => Array.isArray(row?.id) && canonical(row.id) === canonical(key)) ?? null
        const admission = find(system('admission'))
        const manifest = find(system('manifest'))
        const effectiveGeneration = Math.max(admission?.generation ?? 0, manifest?.generation ?? 0)
        if (input.generation !== undefined && input.generation !== effectiveGeneration) {
            return { result: immutableRefusal(ADMISSION_REASON.staleWriter, { field: 'generation' }), admissionGeneration: effectiveGeneration }
        }
        const finalRow = find(opKey('final', id, 'settled'))
        if (finalRow?.result?.kind === 'committed' && find(opKey('due', id, 'finish'))?.state === 'done') {
            return { result: Object.freeze({ ...clone(finalRow.result), replay: true, delivery: finalRow.delivery ?? 'pending' }),
                admissionGeneration: effectiveGeneration }
        }
        const dueRow = find(opKey('due', id, 'finish'))
        if (dueRow?.state === 'live') {
            // Recover executes the exact committed obligation under the
            // persisted effective generation, never a newly priced intent.
            const finished = await this.finish({ id, generation: effectiveGeneration })
            return { result: finished.result, admissionGeneration: effectiveGeneration }
        }
        return { result: immutableRefusal(ADMISSION_REASON.checkpointPending, { field: 'id' }), admissionGeneration: effectiveGeneration }
    }

    async acknowledge(input = {}) {
        const id = input.id ?? input.operationId
        if (!validId(id)) return { result: notAdmitted({ code: 'invalid-input', field: 'id' }) }
        const { value: result } = await this.strict(async tx => {
            const store = tx.objectStore(STORE)
            const finalRow = await requestToPromise(store.get(opKey('final', id, 'settled')))
            if (!finalRow) return notAdmitted({ code: 'checkpoint-pending', field: 'id' })
            if (finalRow.delivery === 'acknowledged') return { ...clone(finalRow.result), replay: true, delivery: 'acknowledged' }
            store.put({ ...clone(finalRow), delivery: 'acknowledged' })
            return { ...clone(finalRow.result), replay: true, delivery: 'acknowledged' }
        })
        return { result }
    }

    async damage(input = {}) {
        const { kind } = input
        if (kind !== 'due' && kind !== 'manifest') {
            return { result: notAdmitted({ code: 'invalid-input', field: 'kind' }) }
        }
        const id = input.id ?? 'id-0'
        await this.strict(async tx => {
            const store = tx.objectStore(STORE)
            const key = kind === 'manifest' ? system('manifest') : opKey('due', id, 'finish')
            const row = await requestToPromise(store.get(key))
            if (!row) return
            store.put({ ...clone(row), [kind === 'manifest' ? 'protocol' : 'state']: 'corrupt' })
        })
        return { result: { kind: 'observed', code: `damaged-${kind}`, id } }
    }

    mapFailure(error, id, phase) {
        const quota = isQuotaError(error) || isQuotaError(error?.cause) || isQuotaError(error?.error)
        const observed = error?.completionObserved === true && error?.completion?.event === 'abort'
        const witness = observed ? error.completion : null
        if (quota) {
            const name = error?.name === 'QuotaExceededError' ? 'QuotaExceededError'
                : error?.cause?.name ?? error?.error?.name ?? error?.name ?? 'QuotaExceededError'
            return aborted({ id, code: 'quota', phase, nativeError: name,
                completionObserved: observed, completion: witness })
        }
        if (error?.explicitAbort === true || error?.aborted === true || error?.name === 'AbortError') {
            return aborted({ id, code: error?.explicitAbort === true ? 'explicit-abort' : 'transaction-error', phase,
                completionObserved: observed, completion: witness })
        }
        if (error?.nativeAbort) return aborted({ id, code: 'transaction-error', phase,
            completionObserved: observed, completion: witness })
        return unknown({ id, phase, code: 'completion-unobserved' })
    }
}

function describeError(error) {
    return error ? String(error?.stack || error?.message || error) : null
}

export { canonical, freezeDeep, clone, opKey, system, validateManifest, transportRows }
// --- Compatibility surface ------------------------------------------------
// The frozen fake-IDB reproducer opens with ensureFixtureDatabase(factory),
// wraps the resulting db in FixtureDb, and constructs Wallet(db). These are
// thin adapters over the same state machine, never a second authority.

export async function ensureFixtureDatabase({ factory = globalThis.indexedDB, funding = {}, abort = false } = {}) {
    const fixture = new Fixture(factory)
    // A failed observation is not an absence. Only a positive `absent` verdict
    // may authorize bootstrap; anything else must propagate, or a read failure
    // would be laundered into "fresh database".
    const pre = await preflight(factory, { allowAbsent: true })
    const existed = pre.status !== 'absent'
    if (abort) {
        return { existed: false, created: false, aborted: true }
    }
    if (existed) {
        fixture.close()
        return { existed: true, created: false, aborted: false }
    }
    const { result } = await fixture.setup({ balance: funding.balance ?? 101 })
    fixture.close()
    if (result.kind !== 'ready') throw Object.assign(new Error('bootstrap refused'), { code: result.code })
    return { existed: false, created: true, aborted: false }
}

export async function deleteFixtureDatabase(timeoutMs = 5000, factory = globalThis.indexedDB) {
    const idb = factoryOf(factory)
    await new Promise((resolve, reject) => {
        const request = idb.deleteDatabase(DB_NAME)
        const timer = setTimeout(() => reject(new Error('deleteDatabase timed out')), timeoutMs)
        const done = (fn, value) => { clearTimeout(timer); fn(value) }
        request.onblocked = () => done(reject, new Error('database deletion blocked'))
        request.onsuccess = () => done(resolve, true)
        request.onerror = () => done(reject, request.error)
    })
}

export class FixtureDb {
    constructor(db) {
        if (!db || typeof db.transaction !== 'function') throw new TypeError('FixtureDb requires an IDBDatabase')
        this.db = db
        this.fixture = new Fixture({ open: () => db })
        this.fixture.db = db
    }

    static async open(factory = globalThis.indexedDB) {
        return new FixtureDb(await openDatabase(factoryOf(factory), { forWrite: true }))
    }

    async read(tx, key) {
        return requestToPromise(tx.objectStore(STORE).get(Array.from(key)))
    }

    async readAll(tx) {
        return transportRows(await requestToPromise(tx.objectStore(STORE).getAll()))
    }

    async strict(names, fn, options = {}) {
        if (!names.includes(STORE)) throw new TypeError('strict scope must overlap the records store')
        const tx = this.db.transaction(names, 'readwrite')
        const done = transactionDone(tx)
        done.catch(() => {})
        const outcome = { value: null, completion: null }
        try {
            outcome.value = await Promise.race([Promise.resolve(fn(tx, options)), done.then(() => outcome.value)])
        } catch (error) {
            try { tx.abort() } catch { /* already settled */ }
            throw error
        }
        outcome.completion = await done
        if (outcome.completion.aborted) {
            return { value: outcome.value, completion: { event: 'abort', completionObserved: true }, aborted: true }
        }
        return { ...outcome, completion: { ...outcome.completion, event: 'complete', durability: tx.durability ?? 'strict' } }
    }

    async snapshot() {
        const snap = await this.fixture.snapshot()
        const wallet = Array.isArray(snap.rows)
            ? snap.rows.find(row => Array.isArray(row.id) && canonical(row.id) === canonical(system('wallet'))) ?? null
            : null
        return { rows: snap.rows ?? [], wallet, status: snap.status }
    }
}

export class Wallet {
    constructor(db, { writerSessionId = 'session-0' } = {}) {
        if (!db) throw new TypeError('Wallet requires a FixtureDb')
        this.db = db
        this.writerSessionId = writerSessionId
    }

    _target(id, kind, intent) {
        return freezeDeep({ type: kind, id, intent, epoch: EPOCH })
    }

    _mapFailure(error, target, id) {
        const mapped = this.db.fixture.mapFailure(error, id, 'execution')
        return { ...mapped, target }
    }

    async accept(id, request, hooks = {}) {
        const amount = request?.amount ?? request?.selected?.amount ?? request?.stake
        const prepared = { id, stake: amount, generation: request?.generation }
        const result = await this.db.fixture.accept(prepared)
        if (hooks.preCommit === 'quota') {
            return { result: aborted({ id, code: 'quota', phase: 'execution' }), completion: null }
        }
        if (hooks.preCommit === 'explicit-abort') {
            return { result: aborted({ id, code: 'explicit-abort', phase: 'execution' }), completion: null }
        }
        return { result: result.result, completion: result.completion ?? null }
    }

    async finish(id, hooks = {}) {
        const result = await this.db.fixture.finish({ id })
        if (hooks.preCommit === 'quota') {
            return { result: aborted({ id, code: 'quota', phase: 'execution' }), completion: null }
        }
        if (hooks.preCommit === 'explicit-abort') {
            return { result: aborted({ id, code: 'explicit-abort', phase: 'execution' }), completion: null }
        }
        return { result: result.result, completion: result.completion ?? null }
    }

    async acknowledge(id) {
        return this.db.fixture.acknowledge({ id })
    }

    async closeAdmission() {
        await this.db.fixture.strict(async tx => {
            const admission = await requestToPromise(tx.objectStore(STORE).get(system('admission')))
            tx.objectStore(STORE).put({ ...(admission ?? { closed: false, generation: 0 }), closed: true,
                generation: (admission?.generation ?? 0) + 1 })
        })
        return { closed: true }
    }
}
