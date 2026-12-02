// QA28 V5 acceptance-oracle fast fake-adapter test.
// Run: node --test scripts/qa28-fixture/acceptance.test.mjs
//
// The PASS tier drives the ACTUAL fixture through `createFixture(factory)`
// from ./scenarios.mjs with `new IDBFactory()` from the pinned fake-indexeddb
// dev dependency. No duplicated wallet/logic. Native quota and native restart
// are explicitly SKIP here; a deliberately wrong wrapper is used only for the
// negative failure-witness check.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, readdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sandboxDisableArg } from './run.mjs'
import { fileURLToPath } from 'node:url'
import { createFixture, traceFactory } from './scenarios.mjs'
import { runAcceptance, loadVectors, RESTART_CONTRACT, QUOTA_KEY_SEAM } from './acceptance.mjs'

const ORACLE_SHA256 = 'e041d75d2385b0fee6a41938f3401084c81e507f764476c931c660fa314e489f'

// The pinned vector file ships beside this suite, so CI needs no machine path.
// QA28_ORACLE_JSON may name another copy of the same vectors; the digest pin
// is what authorizes the bytes in either case, so a substituted oracle fails
// closed.
const DEFAULT_ORACLE = fileURLToPath(new URL('./synthetic-oracle.json', import.meta.url))

async function explicitOraclePath() {
    const path = process.env.QA28_ORACLE_JSON || DEFAULT_ORACLE
    const digest = createHash('sha256').update(await readFile(path)).digest('hex')
    if (digest !== ORACLE_SHA256) throw new Error(`QA28 oracle SHA-256 mismatch: ${digest}`)
    return path
}

// Fail closed: the fake matrix and literal checks derive vectors only from
// the SHA-256-pinned oracle path, never from an embedded literal fallback.
const oracleResult = await explicitOraclePath().then(
    path => ({ path }),
    error => ({ error }),
)

function verifiedVectors() {
    if (oracleResult.error) throw oracleResult.error
    return loadVectors(oracleResult.path)
}


async function loadIndexedDb() {
    if (process.env.QA28_FAKE_INDEXEDDB_PATH) {
        const { pathToFileURL } = await import('node:url')
        const mod = await import(pathToFileURL(process.env.QA28_FAKE_INDEXEDDB_PATH).href)
        const F = mod.IDBFactory ?? mod.default?.IDBFactory
        if (typeof F !== 'function') throw new Error('QA28_FAKE_INDEXEDDB_PATH has no IDBFactory export')
        return F
    }
    const mod = await import('fake-indexeddb')
    return mod.IDBFactory ?? mod.default?.IDBFactory
}

function makeDriver(Factory) {
    const factories = new Map()
    const calls = new Map() // one call function per (instance, tab)
    const keyOf = (instance, tab) => `${instance}\u0000${tab}`
    const callFor = (instance, tab) => {
        const key = keyOf(instance, tab)
        if (!factories.has(instance)) factories.set(instance, new Factory())
        if (!calls.has(key)) calls.set(key, createFixture(factories.get(instance)))
        return calls.get(key)
    }
    return {
        native: false,
        async call(instance, tab, step, input = {}) {
            const call = callFor(instance, tab)
            return call(step, input)
        },
        async reload(instance, tab) { calls.delete(keyOf(instance, tab)) },
        async restart() { throw new Error('native restart unavailable on fake tier') },
        async quota() { throw new Error('native quota unavailable on fake tier') },
    }
}

test('frozen literals load and reject mutation', async () => {
    const v = await verifiedVectors()
    assert.deepEqual(v.primary.initial, [101,0,0,0])
    assert.deepEqual(v.contention.afterWinnerFinish, [90,3,2,1])
    assert.deepEqual(v.exactAndZero.finishNext1, [49,4,4,2])
    assert.throws(() => { v.primary.initial[0] = 999 }, TypeError)
})

test('empty oracle file is rejected (missing required vector)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qa28-oracle-'))
    const path = join(dir, 'oracle.json')
    try {
        await writeFile(path, '{}', 'utf8')
        await assert.rejects(
            () => loadVectors(path),
            err => err instanceof Error && /QA28 frozen oracle missing:/.test(err.message),
        )
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
})

test('V5 matrix against actual fixture on fake-indexeddb reports named PASS receipts', async () => {
    const vectors = await verifiedVectors()
    const F = await loadIndexedDb()
    assert.equal(typeof F, 'function')
    const report = await runAcceptance(makeDriver(F), { vectors })
    for (const { name, status, assertions } of report.results) {
        console.log(`${status} ${name}: ${assertions.length} assertions`)
    }
    console.log(`QA28_MATRIX ${JSON.stringify({ ...report.summary, failedAssertions: report.summary.failedAssertions.length })}`)
    for (const r of report.results) {
        assert.equal(typeof r.name, 'string')
        assert.ok(r.assertions.length > 0, `${r.name}: no assertions`)
        assert.ok(Array.isArray(r.receipts))
        for (const a of r.assertions) {
            assert.equal(typeof a.name, 'string')
            assert.equal(typeof a.pass, 'boolean')
            assert.ok('expected' in a && 'actual' in a)
        }
    }
    assert.ok(report.results.length >= 9)
    assert.ok(report.summary.assertions >= 30)
    assert.equal(report.summary.fail, 0, JSON.stringify(report.summary.failedAssertions, null, 2))
    assert.equal(report.summary.skip, 2) // native restart + native quota
    assert.equal(report.summary.status, 'PASS')
    assert.match(report.summary.unsupportedTier, /native/)
})

test('deliberately wrong wrapper exposes FAIL with developer witness', async () => {
    const driver = { async call() { return { result: { kind: 'observed' }, snapshot: { rows: [], state: [0, 0, 0, 0] } } } }
    const report = await runAcceptance(driver, { filter: n => n.includes('bootstrap') })
    assert.equal(report.summary.status, 'FAIL')
    assert.ok(report.summary.failedAssertions.length > 0)
    const f = report.summary.failedAssertions[0]
    assert.ok(f.case && f.name && 'expected' in f && 'actual' in f)
})

test('abort-after-put observes native onabort before returning rows', async () => {
    const F = await loadIndexedDb()
    const gate = { abortDispatched: 0, lastEvent: null }
    // Gated factory: each opened db's readwrite transaction records the
    // native terminal event, so we can prove no envelope is returned early.
    class GatedFactory extends F {
        open(name, version) {
            const request = super.open(name, version)
            request.addEventListener('success', () => {
                const db = request.result
                const transaction = db.transaction.bind(db)
                db.transaction = (...args) => {
                    const tx = transaction(...args)
                    if (String(args[1]) === 'readwrite') {
                        tx.addEventListener('abort', () => { gate.abortDispatched += 1; gate.lastEvent = 'abort' })
                        tx.addEventListener('complete', () => { gate.lastEvent = 'complete' })
                    }
                    return tx
                }
            })
            return request
        }
    }
    const call = createFixture(new GatedFactory())
    const rowsOf = e => e.snapshot.rows
    const settled = async (step, input) => {
        gate.lastEvent = null
        const before = gate.abortDispatched
        const env = await call(step, input)
        return { env, observedBeforeReturn: gate.abortDispatched > before, eventAtReturn: gate.lastEvent }
    }

    await call('setup', { balance: 101 })
    const initial = rowsOf(await call('snapshot', {}))

    const start = await settled('start', { id: 'op-A', stake: 25, fault: 'abort-after-put' })
    assert.equal(start.env.result.kind, 'aborted')
    assert.equal(start.env.result.code, 'explicit-abort')
    assert.equal(start.env.result.completionObserved, true)
    assert.equal(start.env.completion.event, 'abort')
    assert.equal(start.eventAtReturn, 'abort')
    assert.equal(start.observedBeforeReturn, true)
    assert.deepEqual(rowsOf(start.env), initial)

    await call('start', { id: 'op-A', stake: 25 })
    const accepted = rowsOf(await call('snapshot', {}))
    const finish = await settled('finish', { id: 'op-A', fault: 'abort-after-put' })
    assert.equal(finish.env.result.kind, 'aborted')
    assert.equal(finish.env.result.code, 'explicit-abort')
    assert.equal(finish.env.result.completionObserved, true)
    assert.equal(finish.env.completion.event, 'abort')
    assert.equal(finish.eventAtReturn, 'abort')
    assert.equal(finish.observedBeforeReturn, true)
    assert.deepEqual(rowsOf(finish.env), accepted)
    assert.ok(gate.abortDispatched >= 2)
})

test('native QuotaExceededError on abort maps to aborted/quota with provenance', async () => {
    const F = await loadIndexedDb()
    const gate = { abortDispatched: 0, lastEvent: null, injected: 0 }
    // Inject a real DOMException into fake-indexeddb's request operation so
    // its genuine request-error -> transaction-abort dispatch drives the
    // path under test. No tx.error mutation and no 64 MiB payload cloning.
    class QuotaFaultFactory extends F {
        open(name, version) {
            const openRequest = super.open(name, version)
            openRequest.addEventListener('success', () => {
                const db = openRequest.result
                const transaction = db.transaction.bind(db)
                db.transaction = (...args) => {
                    const tx = transaction(...args)
                    if (String(args[1]) !== 'readwrite') return tx
                    tx.addEventListener('abort', () => { gate.abortDispatched += 1; gate.lastEvent = 'abort' })
                    tx.addEventListener('complete', () => { gate.lastEvent = 'complete' })
                    const objectStore = tx.objectStore.bind(tx)
                    tx.objectStore = storeName => {
                        const store = objectStore(storeName)
                        const put = store.put.bind(store)
                        store.put = (value, key) => {
                            const isFiller = value?.id?.[1] === 'quota-filler'
                            const req = put(isFiller ? { id: value.id } : value, key)
                            if (isFiller) {
                                gate.injected += 1
                                const pending = tx._requests.find(r => r.request === req)
                                assert.ok(pending)
                                pending.operation = () => { throw new DOMException('fake test quota', 'QuotaExceededError') }
                            }
                            return req
                        }
                        return store
                    }
                    return tx
                }
            })
            return openRequest
        }
    }
    const call = createFixture(new QuotaFaultFactory())
    const rowsOf = e => e.snapshot.rows
    await call('setup', { balance: 101 })
    const before = rowsOf(await call('snapshot', {}))

    const startEnv = await call('start', { id: 'op-Q', stake: 25, fault: 'quota' })
    assert.ok(gate.injected >= 1)
    assert.equal(gate.lastEvent, 'abort')
    assert.equal(startEnv.result.kind, 'aborted')
    assert.equal(startEnv.result.code, 'quota')
    assert.equal(startEnv.result.nativeError.name, 'QuotaExceededError')
    assert.equal(startEnv.error.name, 'QuotaExceededError')
    assert.equal(startEnv.result.completionObserved, true)
    assert.equal(startEnv.completion.event, 'abort')
    assert.deepEqual(rowsOf(startEnv), before)

    // Leg 2: a normal accepted image, then a quota cut on finish.
    await call('start', { id: 'op-Q', stake: 25 })
    const accepted = rowsOf(await call('snapshot', {}))
    const finishEnv = await call('finish', { id: 'op-Q', fault: 'quota' })
    assert.equal(gate.lastEvent, 'abort')
    assert.equal(finishEnv.result.kind, 'aborted')
    assert.equal(finishEnv.result.code, 'quota')
    assert.equal(finishEnv.result.nativeError.name, 'QuotaExceededError')
    assert.equal(finishEnv.error.name, 'QuotaExceededError')
    assert.equal(finishEnv.result.completionObserved, true)
    assert.equal(finishEnv.completion.event, 'abort')
    assert.deepEqual(rowsOf(finishEnv), accepted)
})

// --- Production-seam tests: real CdpPipe / shutdown helpers, stubbed spawn ---

// The native quota case runs inside ONE lifecycle because Chromium 152 caches
// an origin's bucket space for 30s: an override applied after that origin has
// navigated or opened need not reach the next write, and no sleep fixes it.
// This drives `runAcceptance` with a synthetic native driver that models that
// cache rule, so a case which applies the quota per step (or after setup) fails
// here even though every individual transaction still aborts.
test('quota: the whole case runs inside one pre-access override window', async () => {
    const vectors = await verifiedVectors()
    const F = await loadIndexedDb()
    const factories = new Map()
    const clients = new Map()
    // Bucket-space cache: an origin that has been accessed keeps its quota
    // until 30s pass. Only a fresh origin observes a new override.
    const accessed = new Set()
    const overrides = new Map()
    const originOf = instance => `origin:${instance}`
    const clientFor = (instance, tab) => {
        const key = `${instance}\u0000${tab}`
        if (!factories.has(instance)) factories.set(instance, new F())
        if (!clients.has(key)) clients.set(key, createFixture(factories.get(instance)))
        return clients.get(key)
    }
    const dispatch = async (instance, tab, step, input) => {
        accessed.add(originOf(instance))
        return clientFor(instance, tab)(step, input)
    }
    // A quota cut only exists while its origin's override is active AND was set
    // before the origin was first accessed. Otherwise the cached bucket space
    // serves the write and the oversized put succeeds.
    // fake-indexeddb has no real storage quota, so the cut itself is modelled:
    // it performs NO write and reports only the wallet's abort shape. What this
    // regression proves is the driver ORDERING the wallet cannot observe - that
    // every cut runs inside one pre-access override window.
    const cut = async (instance, tab, step, input) => {
        const key = originOf(instance)
        const active = overrides.get(key)
        if (!active || active.afterAccess) throw new Error(`quota cut ran without a pre-access override: ${instance} ${step}`)
        const snapshot = (await clientFor(instance, tab)('snapshot', {})).snapshot
        return {
            result: { kind: 'aborted', code: 'quota', id: input.id, phase: step, completionObserved: true,
                completion: { event: 'abort' }, nativeError: { name: 'QuotaExceededError' } },
            snapshot,
            completion: { event: 'abort' },
            error: { name: 'QuotaExceededError' },
        }
    }
    const driver = {
        native: true,
        call: (instance, tab, step, input = {}) => dispatch(instance, tab, step, input),
        async withQuota(instance, operation) {
            const key = originOf(instance)
            if (accessed.has(key) || overrides.has(key)) throw new Error(`quota lifecycle requires a never-used origin: ${instance}`)
            overrides.set(key, { afterAccess: false, size: 32 * 1024 * 1024 })
            try {
                return await operation({ instance, origin: key, quotaSize: 32 * 1024 * 1024 })
            } finally {
                overrides.delete(key)
            }
        },
        async quota(instance, tab, step, input = {}) { return cut(instance, tab, step, input) },
        async reload(instance, tab) { clients.delete(`${instance}\u0000${tab}`) },
        async restart() { throw new Error('native restart unavailable on this tier') },
    }
    const report = await runAcceptance(driver, { vectors, filter: name => name === 'native-quota-both-legs' })
    assert.equal(report.summary.fail, 0, JSON.stringify(report.summary.failedAssertions, null, 2))
    assert.equal(report.summary.status, 'PASS')

    // Negative witness, same case: applying the override only after the origin
    // was accessed must NOT pass. Without this, the positive run above could be
    // green for an unrelated reason.
    const stale = {
        ...driver,
        async withQuota(instance, operation) {
            const key = originOf(instance)
            accessed.add(key)
            overrides.set(key, { afterAccess: true, size: 32 * 1024 * 1024 })
            try { return await operation({ instance, origin: key, quotaSize: 32 * 1024 * 1024 }) } finally { overrides.delete(key) }
        },
    }
    const staleReport = await runAcceptance(stale, { vectors, filter: name => name === 'native-quota-both-legs' })
    assert.equal(staleReport.summary.fail, 1, 'a post-access override is not proof and must fail the cut')

    // Reuse the adapter on a fresh image. Reject only after the callback
    // completes, as a failed verification of the restored quota would.
    for (const state of [factories, clients, accessed, overrides]) state.clear()
    const events = []
    const restoreFailure = 'synthetic quota restore verification rejected'
    const rejectedRestore = {
        ...driver,
        async withQuota(instance, operation) {
            await driver.withQuota(instance, operation)
            events.push('restore:rejected')
            throw new Error(restoreFailure)
        },
        async quota(instance, tab, step, input) {
            const result = await driver.quota(instance, tab, step, input)
            events.push(`cut:${step}`)
            return result
        },
        async call(instance, tab, step, input) {
            events.push(`call:${step}`)
            return driver.call(instance, tab, step, input)
        },
        async reload() { events.push('reload') },
    }
    const restoreReport = await runAcceptance(rejectedRestore, { vectors, filter: name => name === 'native-quota-both-legs' })
    assert.equal(restoreReport.summary.status, 'FAIL')
    assert.ok(restoreReport.results[0].error?.includes(restoreFailure), 'the restore rejection is the reported failure')
    assert.deepEqual(restoreReport.summary.failedAssertions.map(a => a.name), ['native-quota-both-legs: case completed'])
    assert.deepEqual(events, ['call:setup', 'call:snapshot', 'cut:start', 'call:start', 'cut:finish', 'restore:rejected'],
        'both cuts complete, but rejected restoration dispatches neither settlement nor reload')
})

test('quota runner: exact override across both cuts and bounded restoration on failure', async () => {
    const cap = 32 * 1024 * 1024
    const origin = 'http://127.0.0.1:9999'
    const override = 'Storage.overrideQuotaForOrigin', read = 'Storage.getUsageAndQuota'
    const apply = [override, { origin, quotaSize: cap }], restore = [override, { origin }], usage = [read, { origin }]
    for (const [fault, reads, cuts, reason] of [
        ['none', 4, ['start', 'finish'], null],
        ['apply timeout', 1, [], /quota apply: .*timed out/],
        ['bad initial readback', 2, [], /before first access/],
        ['wrong start cap', 3, [], /at cut start/],
        ['wrong finish cap', 4, ['start'], /at cut finish/],
        ['unproven restore', 4, ['start', 'finish'], /not proven inactive/],
        ['body timeout', 2, [], /quota lifecycle work timed out/],
        ['checkpoint failure', 2, [], /checkpoint failed/],
    ]) {
        const commands = [], dispatched = []
        const instance = 'native-quota'
        const rec = { name: instance, urls: { root: `${origin}/` }, clients: new Map(), quotas: [] }
        const evidence = { instances: {}, calls: [], tabs: {} }
        let active = false, readCount = 0, checkpoint = 0
        let releaseBody, body
        const pendingBody = new Promise(resolve => { releaseBody = resolve })
        const until = performance.now() + (fault === 'body timeout' ? 1400 : 5000)
        const d = createQuotaDriver({
            instanceOf: () => rec, evidence, matrixDeadline: () => until,
            commandMs: fault === 'apply timeout' ? 25 : 500, restoreMs: 200,
            writeEvidence() {
                if (++checkpoint === 1 && fault === 'checkpoint failure') throw new Error('checkpoint failed')
            },
            cdp: { async send(method, params) {
                commands.push([method, params])
                if (method === override) {
                    active = Object.hasOwn(params, 'quotaSize')
                    if (active && fault === 'apply timeout') return new Promise(() => {})
                    return {}
                }
                assert.equal(method, read)
                readCount += 1
                if (fault === 'bad initial readback' && readCount === 1) return null
                if ((fault === 'wrong start cap' && readCount === 2) || (fault === 'wrong finish cap' && readCount === 3)) {
                    return { overrideActive: true, quota: String(cap) }
                }
                return { overrideActive: active || fault === 'unproven restore', quota: cap }
            } },
            async invoke(_instance, _tab, step, input) {
                assert.equal(active, true, 'dispatch stays inside the override')
                assert.equal(input.fault, 'quota')
                dispatched.push(step)
            },
        })
        await assert.rejects(d.quota(instance, 'tab-1', 'start'), /requires an active/)
        const lifecycle = d.withQuota(instance, () => {
            assert.deepEqual(commands, [apply, usage], 'readback precedes any origin access')
            d.assertCallAllowed(instance)
            body = (async () => {
                if (fault === 'body timeout') await pendingBody
                await d.quota(instance, 'tab-1', 'start')
                await d.quota(instance, 'tab-1', 'finish')
            })()
            return body
        })
        if (reason) {
            await assert.rejects(lifecycle, reason, fault)
            assert.throws(() => d.assertCallAllowed(instance), /requires an active/, fault)
        } else {
            await lifecycle
            d.assertCallAllowed(instance)
        }
        if (fault === 'body timeout') {
            releaseBody()
            await assert.rejects(body, /requires an active/, 'timed-out work cannot dispatch a late cut')
        }
        await assert.rejects(d.quota(instance, 'tab-1', 'finish'), /requires an active/)
        assert.deepEqual(dispatched, cuts, fault)
        assert.deepEqual(commands, [apply, ...Array(reads - 1).fill(usage), restore, usage], fault)
    }
})

test('quota: a persisted filler is bounded in receipts and blocks fresh admission', async () => {
    const F = await loadIndexedDb()
    const seen = []
    // Observe puts on the fixture's OWN connection: the wrapper is installed
    // when that open succeeds, before any transaction exists. Seeding through a
    // separate connection would not be the handle the fixture later uses.
    class ObservedFactory extends F {
        open(name, version) {
            const request = super.open(name, version)
            request.addEventListener('success', () => {
                const db = request.result
                const transaction = db.transaction.bind(db)
                db.transaction = (...args) => {
                    const tx = transaction(...args)
                    if (String(args[1]) !== 'readwrite') return tx
                    const store = tx.objectStore.bind(tx)
                    tx.objectStore = storeName => {
                        const s = store(storeName)
                        const put = s.put.bind(s)
                        s.put = value => {
                            if (value?.id?.[1] === 'quota-filler') {
                                seen.push({ type: value.payload?.constructor?.name ?? typeof value.payload, bytes: value.payload?.byteLength ?? 0 })
                            }
                            return put(value)
                        }
                        return s
                    }
                    return tx
                }
            })
            return request
        }
    }
    const call = createFixture(new ObservedFactory())
    await call('setup', { balance: 101 })
    const cut = await call('start', { id: 'op-fill', stake: 25, fault: 'quota' })
    assert.deepEqual(seen, [{ type: 'Uint8Array', bytes: 64 * 1024 * 1024 }], 'a real 64 MiB typed payload is put')
    // fake-indexeddb enforces no storage quota, so this leg cannot abort: the
    // claim under test is the payload the seam hands to the store, not the
    // abort (the injected-DOMException case above covers the mapping, and the
    // native case requires the key's absence independently).
    assert.equal(seen.length, 1, 'exactly one filler put was issued')
    const rows = cut.snapshot.rows
    const filler = rows.find(row => row.id?.[1] === 'quota-filler')
    assert.deepEqual(filler?.id, [1, 'quota-filler', 'op-fill'])
    assert.deepEqual(filler?.payload, { transport: 'omitted', kind: 'Uint8Array', bytes: 64 * 1024 * 1024 })
    const receipt = JSON.stringify(cut)
    assert.ok(receipt.length < 32768, 'the failing image has a bounded receipt')
    assert.deepEqual(JSON.parse(receipt).snapshot.rows, rows)
    const refused = await call('start', { id: 'op-new', stake: 25 })
    assert.deepEqual([refused.result.kind, refused.result.code], ['not-admitted', 'capacity'])
    assert.deepEqual(refused.snapshot.rows, rows)
    const replay = await call('start', { id: 'op-fill', stake: 25 })
    assert.deepEqual(replay.result, { ...cut.result, replay: true })
    assert.deepEqual(replay.snapshot.rows, rows)
})
// No browser, no bwrap: a controllable EventEmitter stands in for child stdio
// while the shipped pipe and shutdown gates run unmodified.

import { EventEmitter } from 'node:events'
import {
    CdpPipe, withTimeout, oracleVectorsMatch, assertNotShuttingDown,
    shutdownAll, killBrowser, teardownFor, Browser, launchBrowser,
    registerBrowser, trackRegistryTask, browserRegistry, registryTasks,
    isShuttingDown, setSignalGroup, finalizeStatus, waitStreamEnd, createInitialBrowser,
    writeReceipt, createQuotaDriver,
} from './run.mjs'

// The runner never signals an unowned group in tests: the injected recorder
// replaces the real kill entirely, only records intent, and can schedule the
// stub child's SIGKILL exit and stream events in the intended order.
const signals = []
let scheduledKill = null
setSignalGroup((pid, signal) => {
    signals.push({ pid, signal })
    const pending = scheduledKill
    scheduledKill = null
    if (pending) pending(pid, signal)
})

function fakeChild() {
    const streams = [0, 1, 2, 3, 4].map(() => {
        const s = new EventEmitter()
        s.destroyed = false
        s.readableEnded = false
        s.write = () => true
        s.end = () => { s.readableEnded = true; s.emit('end') }
        return s
    })
    const child = new EventEmitter()
    child.stdio = streams
    child.pid = 424242
    child.exitCode = null
    child.signalCode = null
    return child
}

// Drive real killBrowser against a stub child that is still LIVE when the
// teardown begins, so the intentional early-exit guard is not what fires.
// The injected recorder performs the SIGKILL exit, then the requested stream
// events (true 'end', or 'close'/'error') in that order.
function liveChild(opts = {}) {
    const child = fakeChild()
    child.pid = opts.pid ?? 424243
    child.exitCode = null
    child.signalCode = null
    const events = opts.streamEvents ?? [{ stream: 4, event: 'end' }]
    // Only fd4 matters for EOF assertions; 1 and 2 end normally.
    scheduledKill = () => {
        // Exit state synchronously (as a real SIGKILL would), then the stream
        // events on a later macrotask so the drain's listeners are attached.
        child.exitCode = opts.exitCode ?? 0
        child.signalCode = opts.signalCode ?? 'SIGKILL'
        setTimeout(() => {
            for (const idx of [1, 2]) {
                child.stdio[idx].readableEnded = true
                child.stdio[idx].emit('end')
            }
            if (opts.beforeEvents) opts.beforeEvents(child)
            for (const { stream, event, error } of events) {
                const s = child.stdio[stream]
                if (event === 'end') s.readableEnded = true
                if (event === 'error') s.emit('error', error ?? new Error('EIO'))
                else s.emit(event)
            }
        }, 0)
    }
    return child
}

function frame(obj) { return Buffer.from(JSON.stringify(obj) + '\0') }


// Startup regression: model the launch condition behind a recorded owner run
// (CDP reports no page at launch) and prove the real production helper
// creates, attaches and enables the initial tab on one Browser instance
// before any navigation. The seam tests below drive the shipped pipe and
// shutdown gates against a stub child; their identifiers name no real
// process, profile, or receipt.
test('seam: startup creates and enables initial tab when discovery finds no page', async () => {
    const child = fakeChild()
    const cdp = new CdpPipe(child)
    const observed = []
    const createdTargetId = 'target-created-at-startup'
    const attachedSessionId = 'session-attached-at-startup'
    const launch = { executable: 'stub-chrome', pidField: 424242 }
    const stubResponder = method => {
        if (method === 'Target.getTargets') return { targetInfos: [] }
        if (method === 'Target.createTarget') return { targetId: createdTargetId }
        if (method === 'Target.attachToTarget') return { sessionId: attachedSessionId }
        if (method === 'Fetch.enable' || method === 'Page.enable' || method === 'Runtime.enable') return {}
        throw new Error(`unexpected startup CDP method: ${method}`)
    }
    child.stdio[3].write = payload => {
        const { id, method, params, sessionId } = JSON.parse(payload.slice(0, -1))
        observed.push({ id, method, params, sessionId })
        setImmediate(() => child.stdio[4].emit('data', frame({ id, result: stubResponder(method) })))
        return true
    }
    const { targetInfos } = await cdp.send('Target.getTargets')
    assert.deepEqual(targetInfos, [], 'simulated launch snapshot has no page target')

    const browser = await createInitialBrowser(child, cdp, launch, { send: (pipe, method, params = {}, sid) => pipe.send(method, params, sid) })
    assert.equal(browser.child, child, 'one real Browser owns the launch child')
    assert.equal(browser.cdp, cdp, 'one real Browser owns the CDP pipe')
    assert.equal(browser.sessionId, attachedSessionId)
    assert.equal(browser.launch, launch, 'launch evidence fields are preserved')
    assert.equal(typeof browser._witnessOff, 'function', 'the real Browser owns its witness handler')
    const tab = browser.tabs.get('initial')
    assert.deepEqual(tab, { name: 'initial', targetId: createdTargetId, sessionId: attachedSessionId, origin: null })

    const created = observed.filter(c => c.method === 'Target.createTarget')
    assert.equal(created.length, 1, 'exactly one explicit tab creation')
    assert.deepEqual(created[0].params, { url: 'about:blank' })
    assert.equal(created[0].sessionId, undefined, 'createTarget runs on the ROOT pipe, without a session')
    const attached = observed.filter(c => c.method === 'Target.attachToTarget')
    assert.equal(attached.length, 1, 'the returned target is attached exactly once')
    assert.deepEqual(attached[0].params, { targetId: createdTargetId, flatten: true })
    assert.equal(attached[0].sessionId, undefined, 'attach uses the ROOT pipe')
    const enables = observed.filter(c => ['Fetch.enable', 'Page.enable', 'Runtime.enable'].includes(c.method))
    assert.deepEqual(enables.map(c => c.method), ['Fetch.enable', 'Page.enable', 'Runtime.enable'])
    assert.ok(enables.every(c => c.sessionId === attachedSessionId), 'all enables use the attached flattened session')
    assert.equal(observed.find(c => c.method === 'Page.navigate'), undefined, 'no navigation before initial tab is enabled')
    browser._witnessOff()
    for (const held of browserRegistry) if (held.child === child) browserRegistry.delete(held)
})

// Real production startup/teardown seam: the launch's own shared deadline must
// fire on a withheld enable reply, and the failure must drain the sole owned
// child through fd4 EOF rather than leaving the launch pending.
test('seam: a hung startup enable fails the launch deadline and drains the owned child', async () => {
    const child = liveChild({ pid: 424380 })
    const seen = []
    const spawnStub = () => child
    child.stdio[3].write = payload => {
        const { id, method, sessionId } = JSON.parse(payload.slice(0, -1))
        seen.push({ method, sessionId })
        if (method === 'Target.createTarget') setImmediate(() => child.stdio[4].emit('data', frame({ id, result: { targetId: 'startup-target' } })))
        else if (method === 'Target.attachToTarget') setImmediate(() => child.stdio[4].emit('data', frame({ id, result: { sessionId: 'startup-session' } })))
        // Withhold Fetch.enable (and every later reply) on purpose.
        return true
    }
    const cfg = { 'chrome-bin': '/stub/chrome', 'work-dir': '/stub/work', 'host-netns-inode': '4026500000' }
    const failure = await launchBrowser(cfg, '/stub/profile', '4026500001', '4026500001', spawnStub, 60).catch(error => error)

    assert.ok(failure instanceof Error, 'hung startup must reject')
    assert.match(failure.message, /Fetch\.enable timed out after 60ms/, 'failure names the exact hung command')
    assert.ok(seen.some(c => c.method === 'Fetch.enable'), 'the real enable was dispatched before the deadline')
    assert.equal(seen.some(c => c.method === 'Page.navigate'), false, 'no later CDP command after deadline expiry')
    assert.ok(signals.some(s => s.pid === 424380 && s.signal === 'SIGKILL'), 'sole owned child was signalled by the launch drain')
    assert.equal(browserRegistry.size, 0, 'failed launch is not left registered')
    assert.equal(registryTasks.size, 0, 'no launch task remains tracked')
    assert.equal(child.stdio[4].readableEnded, true, 'fd4 EOF observed during the launch drain')
})

// Real production startup seam: a ready CDP settlement can arrive in the same
// tick the monotonic budget expires, winning Promise.race ahead of the overdue
// timer callback. BOTH settlement outcomes — a result frame and a genuine CDP
// error frame — are then late and must be rejected by the shared clock as the
// named budget error, not by "whichever promise settled first". Without that,
// a late ERROR is indistinguishable from an on-time optional-protocol failure
// (launchBrowser's chrome://sandbox corroboration swallows non-deadline
// errors), so the launch would be accepted on an untrustworthy command.
// No real elapsed wait: the production check reads performance.now() on every
// call, so the injected seam advances the clock by hand while the command is
// already in flight. Only the injected child ever replies.
async function lateSettlement(kind, pid, budgetMs = 60000) {
    const child = liveChild({ pid })
    const seen = []
    const sent = []
    let replyEnable = null
    const spawnStub = () => child
    const emit = id => {
        const error = kind === 'error'
        sent.push({ id, ok: !error })
        child.stdio[4].emit('data', frame(error ? { id, error: { message: 'simulated protocol failure' } } : { id, result: {} }))
    }
    child.stdio[3].write = payload => {
        const { id, method } = JSON.parse(payload.slice(0, -1))
        seen.push({ id, method })
        if (method === 'Target.createTarget') setImmediate(() => child.stdio[4].emit('data', frame({ id, result: { targetId: `late-target-${kind}` } })))
        else if (method === 'Target.attachToTarget') setImmediate(() => child.stdio[4].emit('data', frame({ id, result: { sessionId: `late-session-${kind}` } })))
        else if (method === 'Fetch.enable') replyEnable = () => emit(id)
        // Every other method stays withheld: the launch must never reach one.
        return true
    }

    const proto = Object.getPrototypeOf(performance)
    const originalNow = Object.getOwnPropertyDescriptor(proto, 'now')
    const realNow = performance.now.bind(performance)
    let offset = 0
    Object.defineProperty(proto, 'now', {
        configurable: true, writable: true, enumerable: true,
        value: () => realNow() + offset,
    })
    let failure
    try {
        const cfg = { 'chrome-bin': '/stub/chrome', 'work-dir': '/stub/work', 'host-netns-inode': '4026500000' }
        const launched = launchBrowser(cfg, '/stub/profile', '4026500001', '4026500001', spawnStub, budgetMs)
        for (let spin = 0; !replyEnable && spin < 10000; spin++) await new Promise(r => setImmediate(r))
        assert.ok(replyEnable, 'the startup enable was dispatched and is awaiting its reply')
        // The budget is now exhausted. The withheld Fetch.enable settlement
        // arrives ONLY now, when it can no longer be an on-time answer.
        offset = budgetMs
        replyEnable()
        failure = await launched.catch(error => error)
    } finally {
        if (originalNow) Object.defineProperty(proto, 'now', originalNow)
        else delete proto.now
    }
    return { failure, seen, sent, child }
}

test('seam: a reply that lands after the deadline is rejected, not accepted', async () => {
    const budgetMs = 60000
    for (const [kind, pid] of [['result', 424381], ['error', 424382]]) {
        const { failure, seen, sent, child } = await lateSettlement(kind, pid, budgetMs)

        assert.ok(failure instanceof Error, `late ${kind} settlement must still reject the launch`)
        // Positive delivery witness: the raw frame really reached the pipe.
        assert.equal(sent.length, 1, `exactly one raw ${kind} frame was written to fd4`)
        assert.equal(sent[0].ok, kind === 'result', `the delivered frame carries a real CDP ${kind}`)
        // Verdict witness: the budget, not that payload, is the rejection. A
        // gate that only checks fulfillment leaks the raw error text here (the
        // red comparator shows exactly that), so its absence is the proof.
        assert.equal(failure.name, 'LaunchDeadlineError', `late ${kind} settlement is the named deadline error`)
        assert.match(failure.message, new RegExp(`Fetch\\.enable timed out after ${budgetMs}ms`),
            `late ${kind} settlement names the exact late command`)
        assert.ok(!failure.message.includes('simulated protocol failure'),
            `the late ${kind} settlement is the budget verdict, not the raw protocol text`)

        assert.equal(seen.filter(c => c.method === 'Fetch.enable').length, 1, `the late ${kind} command was dispatched exactly once`)
        assert.deepEqual(seen.map(c => c.method), ['Target.createTarget', 'Target.attachToTarget', 'Fetch.enable'],
            `no subsequent CDP command was dispatched after the late ${kind} settlement`)
        assert.ok(signals.some(s => s.pid === pid && s.signal === 'SIGKILL'), `sole owned child was signalled by the launch drain (${kind})`)
        assert.equal(browserRegistry.size, 0, `failed launch is not left registered (${kind})`)
        assert.equal(registryTasks.size, 0, `no launch task remains tracked (${kind})`)
        assert.equal(child.stdio[4].readableEnded, true, `fd4 EOF observed during the launch drain (${kind})`)
    }
})

// The deadline gate must not reclassify an ON-TIME protocol error: a CDP
// error that settles inside the budget propagates as that same error, which is
// what makes the optional chrome://sandbox corroboration able to continue.
test('seam: an on-time CDP protocol error still propagates unchanged', async () => {
    const child = liveChild({ pid: 424383 })
    const spawnStub = () => child
    child.stdio[3].write = payload => {
        const { id, method } = JSON.parse(payload.slice(0, -1))
        if (method === 'Target.createTarget') setImmediate(() => child.stdio[4].emit('data', frame({ id, result: { targetId: 'ontime-target' } })))
        else if (method === 'Target.attachToTarget') setImmediate(() => child.stdio[4].emit('data', frame({ id, result: { sessionId: 'ontime-session' } })))
        else if (method === 'Fetch.enable') setImmediate(() => child.stdio[4].emit('data', frame({ id, error: { message: 'simulated protocol failure' } })))
        return true
    }
    const cfg = { 'chrome-bin': '/stub/chrome', 'work-dir': '/stub/work', 'host-netns-inode': '4026500000' }
    const failure = await launchBrowser(cfg, '/stub/profile', '4026500001', '4026500001', spawnStub, 60000).catch(error => error)

    assert.ok(failure instanceof Error, 'an on-time protocol error still rejects the launch')
    assert.notEqual(failure.name, 'LaunchDeadlineError', 'an on-time error is not reclassified as a deadline error')
    assert.equal(failure.message, 'simulated protocol failure', 'the original on-time CDP error propagates unchanged')
    assert.equal(browserRegistry.size, 0, 'failed launch is not left registered')
    assert.equal(child.stdio[4].readableEnded, true, 'fd4 EOF observed during the launch drain')
})

test('seam: navigation readiness poll cancels promptly during shutdown', async () => {
    // No browser and no signals: send() resolves Page.navigate, but each
    // readiness evaluation reports a still-loading page. Shutdown must cancel
    // the poll well before the 30 s navigation deadline / 15 s join.
    const child = fakeChild()
    const cdp = new CdpPipe(child)
    const browser = new Browser(child, cdp, 'S1', 'stub')
    browser.send = async (method) => {
        if (method === 'Page.navigate') return {}
        return {}
    }
    browser.eval = async (expression) => {
        if (expression.includes('readyState')) return { href: 'http://x/', ready: 'loading' }
        return false
    }
    const started = Date.now()
    const navigating = browser.navigate({ sessionId: 'S1', origin: null }, 'http://x/')
    // Let the poll start before shutdown begins.
    await new Promise(r => setTimeout(r, 30))
    await shutdownAll({ killed: [], failures: [] })
    await assert.rejects(navigating, /shutting down/)
    assert.ok(Date.now() - started < 2000, 'poll cancelled before its 30 s deadline')
})


test('seam: dispatch after tab creation is cancelled by shutdown', async () => {
    // assertNotShuttingDown is re-read after every await in invoke; the
    // production gate itself is tested here without a real browser.
    const evidence = { killed: [], failures: [] }
    await shutdownAll(evidence)
    assert.throws(() => assertNotShuttingDown('fixture dispatch step'), /refusing fixture dispatch step/)
})

test('seam: overlapping restart teardown and shutdown share one drain and both evidences', async () => {
    const child = liveChild({ pid: 424310 })
    const cdp = new CdpPipe(child)
    const browser = { child, cdp, terminal: () => cdp.tail() }
    registerBrowser(browser)
    const before = signals.length
    const restartEvidence = { killed: [], failures: [] }
    const shutdownEvidence = { killed: [], failures: [] }
    const restarted = teardownFor(child, restartEvidence, true, browser)
    const shutdown = shutdownAll(shutdownEvidence)
    await Promise.all([restarted, shutdown])
    const observed = signals.slice(before)
    assert.equal(observed.length, 1, 'exactly one SIGKILL for the shared child')
    assert.equal(restartEvidence.killed.length, 1)
    assert.equal(shutdownEvidence.killed.length, 1)
    assert.equal(restartEvidence.killed[0], shutdownEvidence.killed[0], 'same kill record observed')
    assert.equal(cdp.sealed, true, 'successful drain sealed the CDP pipe')
    assert.equal(shutdownEvidence.cleanup.joined, true)
})

test('seam: relaxed teardown owning a child blocks later strict restart evidence', async () => {
    const child = liveChild({ pid: 424311 })
    const cdp = new CdpPipe(child)
    const browser = { child, cdp, terminal: () => cdp.tail() }
    registerBrowser(browser)
    const relaxed = teardownFor(child, { killed: [], failures: [] }, false, browser)
    // teardownFor fails closed synchronously; keep the strict negative while
    // still awaiting the relaxed drain it must not disturb.
    assert.throws(
        () => teardownFor(child, { killed: [] }, true, browser),
        /relaxed teardown already owns this child/,
    )
    await relaxed
    assert.equal(cdp.sealed, true)
})

test('seam: an unregistered teardown retains the real browser handle passed later', async () => {
    const child = liveChild({ pid: 424312 })
    const cdp = new CdpPipe(child)
    const browser = { child, cdp, terminal: () => cdp.tail() }
    // First call has no handle (launch-failure-style caller); the real handle
    // binds later, before the drain reaches seal/close.
    const first = teardownFor(child, { killed: [], failures: [] }, false)
    const second = teardownFor(child, { killed: [], failures: [] }, false, browser)
    await Promise.all([first, second])
    assert.equal(cdp.sealed, true, 'late-bound CDP was sealed, not dropped')
    assert.equal(cdp.pending.size, 0, 'late-bound CDP was closed')
})

test('seam: teardown keys on ChildProcess identity, not a recycled PID', async () => {
    const signalsBefore = signals.length
    // Model real PID reuse: the first child is fully drained and gone before
    // a second, distinct ChildProcess object is constructed with the same pid.
    const firstChild = liveChild({ pid: 424313 })
    const c1 = new CdpPipe(firstChild)
    const ev1 = { killed: [], failures: [] }
    await teardownFor(firstChild, ev1, false, { child: firstChild, cdp: c1 })
    const secondChild = liveChild({ pid: 424313 })
    const c2 = new CdpPipe(secondChild)
    const ev2 = { killed: [], failures: [] }
    await teardownFor(secondChild, ev2, false, { child: secondChild, cdp: c2 })
    assert.equal(ev1.killed.length, 1)
    assert.equal(ev2.killed.length, 1)
    assert.equal(c1.sealed, true)
    assert.equal(c2.sealed, true)
    assert.notEqual(ev1.killed[0], ev2.killed[0], 'distinct children have distinct drains')
    assert.equal(signals.length - signalsBefore, 2, 'each child received its own SIGKILL')
})

test('seam: strict post-drain restart rejects when the exact held record was lost', async () => {
    const ref = { cdp: null, id: null }
    const child = liveChild({
        pid: 424314,
        beforeEvents: () => ref.cdp.responses.delete(ref.id),
    })
    const cdp = new CdpPipe(child)
    ref.cdp = cdp
    const id = cdp.allocId()
    ref.id = id
    cdp.retain(id)
    const pending = cdp.sendId(id, 'Runtime.evaluate', { expression: '1' }, 'S1')
    assert.equal(cdp.heldRequest(id)?.method, 'Runtime.evaluate')
    await assert.rejects(
        () => teardownFor(child, { killed: [] }, true, { child, cdp }),
        /request record missing after drain/,
    )
    pending.catch(() => {})
})

test('seam: held response arriving between child exit and pipe EOF is observable', async () => {
    const child = fakeChild()
    const cdp = new CdpPipe(child)
    const id = cdp.allocId()
    const pending = cdp.sendId(id, 'Runtime.evaluate', { expression: '1' }, 'S1')
    assert.equal(cdp.heldRequest(id).respondedAt, null)
    child.exitCode = 0
    child.signalCode = 'SIGKILL'
    child.stdio[4].emit('data', frame({ id, sessionId: 'S1', result: { result: { value: 'late' } } }))
    await pending
    // The runner's rule is that a responded held request is never proof.
    assert.equal(Boolean(cdp.heldRequest(id).respondedAt), true)
    child.stdio[4].readableEnded = true
    cdp.seal()
    assert.equal(Boolean(cdp.heldRequest(id).respondedAt), true)
})

test('seam: pipe error or partial frame blocks the EOF seal', () => {
    const errChild = fakeChild()
    const errCdp = new CdpPipe(errChild)
    errChild.stdio[4].emit('error', Object.assign(new Error('boom'), { code: 'EIO' }))
    assert.throws(() => errCdp.seal(), /pipe error before seal/)

    const splitChild = fakeChild()
    const splitCdp = new CdpPipe(splitChild)
    splitCdp._data(Buffer.from('{"id":1,"method":"Runtime.ev'))
    assert.throws(() => splitCdp.seal(), /partial frame/)
})

test('seam: close before seal is refused', async () => {
    const child = fakeChild()
    const cdp = new CdpPipe(child)
    await assert.rejects(() => cdp.close(), /close before confirmed exit/)
})

test('seam: killBrowser accepts a late response arriving before the true end', async () => {
    const ref = { id: null }
    // Recorder kills the still-live child, fd4 delivers one last response
    // frame, then a genuine 'end'.
    const child = liveChild({
        pid: 424301,
        beforeEvents: c => c.stdio[4].emit('data', frame({
            id: ref.id, sessionId: 'S1', result: { result: { value: 'late' } },
        })),
    })
    const cdp = new CdpPipe(child)
    ref.id = cdp.allocId()
    cdp.retain(ref.id)
    const pending = cdp.sendId(ref.id, 'Runtime.evaluate', { expression: '1' }, 'S1')
    const evidence = { killed: [] }
    const teardown = killBrowser({ child, cdp, terminal: () => cdp.tail() }, evidence, true)
    await pending
    await teardown
    assert.equal(cdp.heldRequest(ref.id).respondedAt !== null, true, 'late response recorded as a response')
    assert.equal(evidence.killed.length, 1)
    assert.equal(evidence.killed[0].pipeEof, true)
})

test('seam: killBrowser fails when a stream closes or errors without a true end', async () => {
    for (const kind of ['close', 'error']) {
        const child = liveChild({
            pid: kind === 'close' ? 424302 : 424303,
            streamEvents: [{ stream: 4, event: kind }],
        })
        const cdp = new CdpPipe(child)
        cdp.retain(cdp.allocId())
        await assert.rejects(
            () => killBrowser({ child, cdp, terminal: () => cdp.tail() }, { killed: [] }, true),
            /fd EOF not observed/,
        )
    }
})

test('seam: killBrowser fails when a sent/retained record is lost after drain', async () => {
    const ref = { cdp: null, id: null }
    const child = liveChild({
        pid: 424304,
        beforeEvents: () => ref.cdp.responses.delete(ref.id),
    })
    const cdp = new CdpPipe(child)
    ref.cdp = cdp
    const id = cdp.allocId()
    ref.id = id
    cdp.retain(id)
    const pending = cdp.sendId(id, 'Runtime.evaluate', { expression: '1' }, 'S1')
    // The request is genuinely sent and retained before the pipe loses it
    // mid-drain (the loss is injected by the signal recorder).
    assert.equal(cdp.heldRequest(id)?.method, 'Runtime.evaluate')
    await assert.rejects(
        () => killBrowser({ child, cdp, terminal: () => cdp.tail() }, { killed: [] }, true),
        /request record missing after drain/,
    )
    pending.catch(() => {})
})

test('seam: waitStreamEnd treats destroyed/missing/close/error as not-EOF', async () => {
    assert.equal(await waitStreamEnd(null, 5), false)
    const destroyed = new EventEmitter()
    destroyed.destroyed = true
    assert.equal(await waitStreamEnd(destroyed, 5), false)
    const closed = new EventEmitter()
    closed.destroyed = false
    closed.readableEnded = false
    const p = waitStreamEnd(closed, 50)
    closed.emit('close')
    assert.equal(await p, false)
    const erred = new EventEmitter()
    erred.destroyed = false
    erred.readableEnded = false
    const p2 = waitStreamEnd(erred, 50)
    erred.emit('error', new Error('EIO'))
    assert.equal(await p2, false)
    const ended = new EventEmitter()
    ended.destroyed = false
    ended.readableEnded = false
    const p3 = waitStreamEnd(ended, 50)
    ended.emit('end')
    assert.equal(await p3, true)
})

test('seam: waitStreamEnd accepts a genuine end even after auto-destroy', async () => {
    // Real Node streams are destroyed automatically right after a true end;
    // the readableEnded flag must win over the destroyed flag.
    const auto = new EventEmitter()
    auto.readableEnded = true
    auto.destroyed = true
    assert.equal(await waitStreamEnd(auto, 50), true)
    // End then destroy on a live stream: the end is already recorded.
    const live = new EventEmitter()
    live.readableEnded = false
    live.destroyed = false
    const p = waitStreamEnd(live, 50)
    live.readableEnded = true
    live.destroyed = true
    live.emit('end')
    assert.equal(await p, true)
})

test('seam: a sealed CDP pipe refuses new commands', async () => {
    const child = fakeChild()
    const cdp = new CdpPipe(child)
    cdp.seal()
    await assert.rejects(
        () => cdp.sendId(cdp.allocId(), 'Runtime.evaluate', { expression: '1' }, 'S1'),
        /sealed; refusing new command/,
    )
})

test('seam: relaunch blocked on an owned CDP is released by shutdown teardown', async () => {
    const child = liveChild({ pid: 424305 })
    const cdp = new CdpPipe(child)
    const id = cdp.allocId()
    cdp.retain(id)
    registerBrowser({ child, cdp, terminal: () => cdp.tail() })
    const held = cdp.sendId(id, 'Runtime.evaluate', { expression: '1' }, 'S1')
    const relaunch = trackRegistryTask(held.catch(error => `settled:${error.message}`))
    const evidence = { killed: [], cleanup: null }
    // Teardown drains then closes the owned CDP, releasing the blocked call.
    await shutdownAll(evidence)
    const outcome = await relaunch
    assert.match(String(outcome), /settled:CDP pipe closed/)
    assert.equal(registryTasks.size, 0, 'blocked relaunch joined after teardown')
    assert.equal(evidence.cleanup.joined, true)
})

test('seam: an injected recorder receives owned-group signals, never a host kill', async () => {
    const evidence = { killed: [], cleanup: null }
    const child = liveChild({ pid: 987654 })
    const cdp = new CdpPipe(child)
    registerBrowser({ child, cdp, terminal: () => cdp.tail() })
    const before = signals.length
    await shutdownAll(evidence)
    const seen = signals.slice(before)
    assert.ok(seen.length >= 1, 'shutdown must ask the seam to signal the owned group')
    assert.ok(seen.every(s => s.pid === 987654 && s.signal === 'SIGKILL'))
})

test('seam: a relaunch pending at shutdown is joined and not signalled', async () => {
    const evidence = { killed: [], cleanup: null }
    // Registered while the gate is still open; a controlled in-flight relaunch.
    let released = false
    const relaunch = trackRegistryTask(new Promise(resolve => {
        setTimeout(() => { released = true; resolve('relaunched') }, 30).unref?.()
    }))
    const before = signals.length
    await shutdownAll(evidence)
    await relaunch
    assert.equal(released, true, 'pending relaunch must run to completion')
    assert.equal(registryTasks.size, 0, 'joined relaunch leaves no tracked task')
    assert.equal(signals.length, before, 'a task with no owned child is never signalled')
    assert.equal(evidence.cleanup.joined, true)
})

// Must stay AFTER the two shutdown tests above: shuttingDown is process-global
// and intentionally latches for the life of the runner.

test('seam: shutdown sets the gate before the first await and refuses relaunch', async () => {
    const evidence = { killed: [], cleanup: null }
    const child = fakeChild()
    const cdp = new CdpPipe(child)
    registerBrowser({ child, cdp, terminal: () => cdp.tail() })
    child.exitCode = 0
    child.signalCode = 'SIGKILL'
    for (const s of child.stdio) s.readableEnded = true
    const running = shutdownAll(evidence)
    assert.equal(isShuttingDown(), true, 'gate must be set before the first await')
    assert.throws(() => assertNotShuttingDown('browser launch'), /shutting down/)
    await running
    assert.equal(browserRegistry.size, 0)
    assert.equal(registryTasks.size, 0)
    assert.equal(evidence.cleanup.joined, true)
})

test('seam: a pending task that never settles is bounded, not hung', async () => {
    const hang = new Promise(() => {})
    await assert.rejects(() => withTimeout(hang, 20, 'join pending tasks'), /timed out/)
})

test('seam: oracle vectors compare structurally, not by object identity', () => {
    const literal = { primary: { accept25: [76, 1, 1, 1] }, typedKeys: { final: ["[1, 'final', id, 'settled']"] } }
    const clone = JSON.parse(JSON.stringify(literal))
    assert.notEqual(clone, literal)
    assert.equal(oracleVectorsMatch(clone, literal), true)
    assert.equal(oracleVectorsMatch({ ...clone, primary: { accept25: [76, 1, 1, 2] } }, literal), false)
    assert.equal(oracleVectorsMatch({ ...clone, extra: 1 }, literal), false)
    assert.equal(oracleVectorsMatch(clone, { ...literal, primary: { accept25: [76, 1, 1, 1], b: [] } }), false)
})

test('seam: production status barrier blocks PASS on a recorded failure', () => {
    const clean = { status: 'PASS', failures: [] }
    assert.equal(finalizeStatus(clean), 'PASS')
    const swallowed = { status: 'PASS', failures: [{ step: 'fetch', message: 'swallowed by Fetch handler' }] }
    assert.equal(finalizeStatus(swallowed), 'FAIL')
    assert.equal(swallowed.status, 'FAIL')
    assert.equal(process.exitCode, 1)
    process.exitCode = 0
})


// --- Bootstrap setup ordering: real fixture, controllable IDB factory ------
// native-retry-02 dispatched `setup({fault:'abort-after-put'})` and never got a
// reply. These regressions pin the three boundaries that can produce that hang,
// using the shipped Fixture code rather than a mock of it.

import { Fixture } from './wallet.mjs'

// Event-driven IDB surface with native event ORDER: upgradeneeded (with a live
// versionchange transaction) precedes success; a requested abort dispatches the
// transaction terminal first and the request error after. Every event is
// delivered only when the test releases it.
function controlledFactory({ existing = false, failPut = false } = {}) {
    const log = []
    const queues = new Map()
    const emit = (name, fn) => { log.push(name); fn?.() }
    const makeRequest = () => ({
        result: undefined, error: null,
        onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null,
    })

    const factory = {
        log,
        queues,
        open() {
            const request = makeRequest()
            const listeners = []
            const transaction = {
                addEventListener(type, fn) { listeners.push({ type, fn }) },
                abort() {
                    emit('abort-requested')
                    // Chromium fires the versionchange transaction's abort
                    // FIRST and the open request's AbortError AFTER it. They
                    // are separate steps here so a test can prove the fixture
                    // does not settle between them.
                    queues.set('abort-terminal', () => {
                        emit('abort-terminal', () => {
                            for (const l of listeners) if (l.type === 'abort') l.fn()
                        })
                    })
                    queues.set('open-error', () => {
                        request.error = { name: 'AbortError' }
                        emit('open-error', () => request.onerror?.())
                    })
                },
                objectStore() {
                    return {
                        getAll() {
                            const r = makeRequest()
                            queues.set('getAll', () => { r.result = []; emit('getAll-success', () => r.onsuccess?.()) })
                            return r
                        },
                        put() {
                            const r = makeRequest()
                            // A refused put must NOT run its success handler; the
                            // native transaction then aborts on its own.
                            queues.set('put', () => {
                                if (failPut) {
                                    // Native behaviour: the failed request aborts
                                    // the transaction itself, with NO explicit
                                    // abort() call from the fixture. The open
                                    // request's terminal error still follows the
                                    // transaction abort, as in Chromium.
                                    r.error = { name: 'DataError' }
                                    emit('put-error', () => r.onerror?.())
                                    queues.set('auto-abort', () => {
                                        emit('auto-abort', () => {
                                            for (const l of listeners) if (l.type === 'abort') l.fn()
                                        })
                                    })
                                    queues.set('open-error', () => {
                                        request.error = { name: 'AbortError' }
                                        emit('open-error', () => request.onerror?.())
                                    })
                                    return
                                }
                                emit('put-success', () => r.onsuccess?.())
                            })
                            return r
                        },
                    }
                },
            }
            request.transaction = existing ? undefined : transaction
            if (existing) {
                // An existing database at the current version: success only,
                // no upgradeneeded and no versionchange transaction.
                queues.set('open-success', () => {
                    request.result = { transaction: () => { throw new Error('no transaction') }, close() { log.push('existing-closed') } }
                    emit('open-success', () => request.onsuccess?.())
                })
                return request
            }
            queues.set('upgrade', () => {
                emit('upgradeneeded', () => request.onupgradeneeded?.({
                    oldVersion: 0,
                    target: { result: { createObjectStore: () => ({ put: () => transaction.objectStore().put() }) } },
                }))
            })
            queues.set('open-success', () => {
                request.result = { transaction: () => transaction, close() {} }
                emit('open-success', () => request.onsuccess?.())
            })
            return request
        },
    }
    return factory
}

test('seam: reopening restores writing but durable closure still refuses', async () => {
    const F = await loadIndexedDb()
    const factory = new F()
    const first = createFixture(factory)
    await first('setup', { balance: 101 })
    await first('close', {})
    assert.equal((await first('start', { id: 'op-A', stake: 25 })).result.code, 'gate-closed')

    // A fresh handle over the SAME database must honour the durable closure,
    // even though its in-memory mode starts as a normal writer session.
    const second = createFixture(factory)
    const refused = await second('start', { id: 'op-B', stake: 25 })
    assert.equal(refused.result.kind, 'not-admitted')
    assert.equal(refused.result.code, 'gate-closed')
    assert.deepEqual(refused.snapshot.state, [101, 0, 0, 0])
})

test('seam: a terminal event delivered with request success is not missed by readAll', async () => {
    const fixture = Object.create(Fixture.prototype)
    fixture.db = {
        transaction: () => {
            const request = { result: [], onsuccess: null, onerror: null }
            const tx = {
                oncomplete: null, onabort: null, onerror: null,
                objectStore: () => ({
                    getAll: () => {
                        // Same task: request success, then the terminal event.
                        queueMicrotask(() => {
                            request.onsuccess?.()
                            tx.oncomplete?.()
                        })
                        return request
                    },
                }),
            }
            return tx
        },
        close() {},
    }
    const rows = await withTimeout(fixture.readAll(), 1000, 'readAll after early complete')
    assert.deepEqual(rows, [], 'a terminal event delivered with the request must not be missed')
})

test('seam: readAll refuses to report rows from an aborted read transaction', async () => {
    const fixture = Object.create(Fixture.prototype)
    fixture.db = {
        transaction: () => {
            const request = { result: [], onsuccess: null, onerror: null }
            const tx = {
                oncomplete: null, onabort: null, onerror: null, error: { name: 'AbortError' },
                objectStore: () => ({
                    getAll: () => {
                        queueMicrotask(() => {
                            request.onsuccess?.()
                            tx.onabort?.()
                        })
                        return request
                    },
                }),
            }
            return tx
        },
        close() {},
    }
    await assert.rejects(
        () => withTimeout(fixture.readAll(), 1000, 'readAll aborted read'),
        err => err.aborted === true && /aborted/.test(err.message),
        'an aborted read is not a snapshot',
    )
})

test('seam: bootstrap fault on an existing database settles instead of hanging', async () => {
    const factory = controlledFactory({ existing: true })
    const fixture = new Fixture(factory)
    const setup = fixture.setup({ balance: 101, fault: 'abort-after-put' })
    await Promise.resolve()
    factory.queues.get('open-success')?.()
    // No upgradeneeded, no transaction, no abort is possible: the call must
    // still resolve, and it must NOT claim an abort that never happened.
    const outcome = await withTimeout(setup, 1500, 'setup on existing database')
    assert.equal(outcome.result.kind, 'not-admitted')
    assert.equal(outcome.result.code, 'incompatible')
    assert.ok(factory.log.includes('existing-closed'), 'the unused connection must be released')
    assert.ok(!factory.log.includes('abort-requested'), 'no abort may be requested without a transaction')
})

test('seam: a close during a pending open cannot let that operation write', async () => {
    const F = await loadIndexedDb()
    const factory = new F()
    const seed = createFixture(factory)
    await seed('setup', { balance: 101 })
    await seed('close', {})
    // Reopen through a fresh handle so the database is durably open again.
    const reopen = createFixture(factory)
    const opened = await reopen('snapshot', {})
    assert.equal(opened.snapshot.status, 'ready')

    // A raw handle with no cached connection: start a write, then close while
    // the open is still in flight. The pre-close operation must not resume as
    // a writer and must not debit anything.
    const { Fixture: RawFixture } = await import('./wallet.mjs')
    const fixture = new RawFixture(factory)
    const pending = fixture.accept({ id: 'op-race', stake: 25 })
    fixture.close()
    const outcome = await pending
    assert.equal(outcome.result.kind, 'aborted', 'a superseded open must not commit')

    const after = await createFixture(factory)('snapshot', {})
    assert.deepEqual(after.snapshot.state, [101, 0, 0, 0], 'no debit may survive a superseded open')
})

test('seam: a close after the transaction opens cannot let that operation debit', async () => {
    const F = await loadIndexedDb()
    const factory = new F()
    const seed = createFixture(factory)
    await seed('setup', { balance: 101 })

    const { Fixture: RawFixture } = await import('./wallet.mjs')
    const fixture = new RawFixture(factory)
    const db = await fixture.open()
    // The exact window the reviewer identified: the transaction already
    // exists, so IndexedDB will let it run to completion, and a close lands
    // before the admission check. Without the session fence this call commits
    // and debits the wallet to 76.
    const realTransaction = db.transaction.bind(db)
    db.transaction = (...args) => {
        const tx = realTransaction(...args)
        fixture.close()
        return tx
    }
    const outcome = await fixture.accept({ id: 'op-fenced', stake: 25 })
    assert.notEqual(outcome.result.kind, 'committed', 'a pre-close transaction must not commit')
    assert.equal(outcome.result.code, 'stale-writer')

    const after = await createFixture(factory)('snapshot', {})
    assert.deepEqual(after.snapshot.state, [101, 0, 0, 0], 'no debit may survive a closed session')
})

test('seam: a close after the finish transaction opens cannot settle it', async () => {
    const F = await loadIndexedDb()
    const factory = new F()
    const seed = createFixture(factory)
    await seed('setup', { balance: 101 })
    await seed('start', { id: 'op-A', stake: 25 })

    const { Fixture: RawFixture } = await import('./wallet.mjs')
    const fixture = new RawFixture(factory)
    const db = await fixture.open()
    const realTransaction = db.transaction.bind(db)
    let arm = false
    db.transaction = (...args) => {
        const tx = realTransaction(...args)
        if (arm) { arm = false; fixture.close() }
        return tx
    }
    arm = true
    const outcome = await fixture.finish({ id: 'op-A' })
    assert.equal(outcome.result.kind, 'not-admitted')
    assert.equal(outcome.result.code, 'stale-writer')

    // The debit stands and the obligation is still owed: no settlement happened.
    const after = await createFixture(factory)('snapshot', {})
    assert.deepEqual(after.snapshot.state, [76, 1, 1, 1], 'a fenced finish must not credit the return')
})

test('seam: a failed funding put is never certified as the requested abort', async () => {
    const factory = controlledFactory({ failPut: true })
    const fixture = new Fixture(factory)
    const setup = fixture.setup({ balance: 101, fault: 'abort-after-put' })
    await Promise.resolve()
    factory.queues.get('upgrade')?.()
    factory.queues.get('put')?.()
    // The failed put aborts the transaction; the open request's own terminal
    // error must still arrive before the verdict is emitted.
    factory.queues.get('auto-abort')?.()
    factory.queues.get('open-error')?.()
    const outcome = await withTimeout(setup, 1500, 'setup with refused put')
    // The transaction did abort, but our put never succeeded, so the requested
    // post-put fault did not run and must not be reported as if it had.
    assert.notEqual(outcome.result.kind, 'aborted', 'a refused put must not be certified as the explicit fault')
    assert.equal(outcome.result.kind, 'unknown')
    assert.equal(outcome.result.code, 'put-error')
    assert.ok(!factory.log.includes('abort-requested'), 'no abort may be requested by a put that failed')
})

test('seam: bootstrap abort waits for the native terminal before the reopen', async () => {
    const factory = controlledFactory()
    const fixture = new Fixture(factory)
    const setup = fixture.setup({ balance: 101, fault: 'abort-after-put' })
    await Promise.resolve()
    factory.queues.get('upgrade')?.()
    factory.queues.get('put')?.()
    // The abort has been REQUESTED but not observed: setup must still be
    // pending, otherwise the following snapshot can race the live transaction.
    let settled = false
    setup.then(() => { settled = true }, () => { settled = true })
    await new Promise(r => setTimeout(r, 20))
    assert.equal(settled, false, 'setup must not resolve on the abort request alone')
    assert.ok(factory.log.includes('abort-requested'))
    // The transaction abort alone must NOT settle: the open request's own
    // AbortError is still outstanding, and settling there released the handle
    // while the request was live (the recorded owner-04 stall).
    factory.queues.get('abort-terminal')?.()
    await new Promise(r => setTimeout(r, 20))
    assert.equal(settled, false, 'setup must not resolve on the transaction abort alone')
    factory.queues.get('open-error')?.()
    const outcome = await withTimeout(setup, 1500, 'setup after both terminals')
    assert.equal(outcome.result.kind, 'aborted')
    assert.equal(outcome.result.code, 'explicit-abort')
    assert.equal(outcome.result.completionObserved, true)
    // The reopen must settle on the same instance: an open that still awaited
    const reopening = fixture.open()
    await Promise.resolve()
    factory.queues.get('upgrade')?.()
    factory.queues.get('open-success')?.()
    const reopened = await withTimeout(reopening, 2000, 'reopen after both terminals')
    assert.ok(reopened, 'the same instance reopened after both terminal witnesses')
})

// The native stall, expressed at the adapter's own terms. Chromium keeps a
// connection live until close() and QUEUES any later open behind it, firing no
// success, error or blocked event. fake-indexeddb cannot show this — it closes
// the handle on abort — which is why the synthetic matrix stayed green while
// the native run deadlocked after the certified abort.
//
// Regression one: the fault's own connection is closed on every exit path, so
// the same-instance reopen settles.
// Regression two: concurrent callers share ONE underlying factory.open, so an
// abandoned open can never leave a second request queued forever.
function queuedFactory() {
    const state = { live: null, queue: [], opens: 0 }
    const pump = () => {
        if (state.live) return
        const req = state.queue.shift()
        if (!req) return
        const db = {
            closed: false,
            close() { this.closed = true; if (state.live === this) state.live = null; pump() },
            // The connection owns createObjectStore; the upgrade event only
            // supplies oldVersion. A stub that puts it on the event target's
            // proxy instead would not be what the runner calls.
            createObjectStore: () => ({
                put() {
                    const put = { onsuccess: null, onerror: null }
                    setTimeout(() => put.onsuccess?.(), 0)
                    return put
                },
            }),
        }
        state.live = db
        let aborted = false
        let ready = false
        const handle = db
        // IndexedDB's `result` getter THROWS while the request is pending and
        // returns the handle only after success. A stub that always exposes it
        // would mask a real InvalidStateError escaping the timeout callback,
        // so the regression would stay green on a broken fixture.
        Object.defineProperty(req, 'result', {
            configurable: true,
            get() {
                if (!ready) {
                    throw Object.assign(new Error('An operation was called on an object on which it is not allowed'), {
                        name: 'InvalidStateError',
                    })
                }
                return handle
            },
        })
        // A transaction abort does NOT close the connection in Chromium: the
        // versionchange transaction rolls back and only an explicit close()
        // releases the database name. A stub that closes here would hide the
        // very leak this regression exists to catch.
        req.transaction = {
            abort() {
                if (aborted) return
                aborted = true
                // Chromium delivers the transaction abort first and the open
                // request's AbortError after it; both are separate facts and
                // the fixture must see the request error too.
                req.error = { name: 'AbortError' }
                setTimeout(() => { req.onabort?.(); req.onerror?.() }, 0)
            },
            addEventListener(type, fn) {
                if (type === 'abort') req.onabort = fn
                if (type === 'complete') req.oncomplete = fn
            },
        }
        setTimeout(() => {
            req.onupgradeneeded?.({ oldVersion: 0, target: { result: db } })
            // Native order: an unaborted versionchange transaction completes,
            // then the open request succeeds.
            setTimeout(() => {
                if (aborted) return
                ready = true
                req.oncomplete?.()
                req.onsuccess?.()
            }, 0)
        }, 0)
    }
    return {
        state,
        open() {
            state.opens += 1
            const req = { onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null,
                transaction: null, error: null }
            state.queue.push(req)
            if (!state.live) pump()
            return req
        },
    }
}

test('seam: a post-abort reopen settles on a queueing adapter', async () => {
    const factory = queuedFactory()
    const fx = new Fixture(factory)
    const fault = await withTimeout(fx.setup({ balance: 101, fault: 'abort-after-put' }), 2000, 'fault')
    assert.equal(fault.result.kind, 'aborted')
    assert.equal(fault.result.completionObserved, true)
    assert.equal(factory.state.live, null, 'the fault left no live connection holding the name')
    // Without the close-on-every-exit-path fix this await never settles.
    const reopened = await withTimeout(fx.open(), 2000, 'reopen')
    assert.ok(reopened, 'the same instance reopened instead of queueing forever')
})

test('seam: concurrent opens share one underlying factory.open', async () => {
    const factory = queuedFactory()
    const fx = new Fixture(factory)
    const before = factory.state.opens
    // Two active callers and an abandoned one: all join a single open request.
    const first = fx.open()
    const second = fx.open()
    const third = fx.open()
    const settled = await withTimeout(Promise.all([first, second, third]), 2000, 'joined opens')
    assert.equal(factory.state.opens - before, 1, 'exactly one factory.open was issued')
    assert.ok(settled.every(db => db === settled[0]), 'every caller received the same connection')
})

test('seam: an open that never fires any event is bounded, not hung', async () => {
    const deadFactory = { open: () => ({ onsuccess: null, onerror: null, onblocked: null,
        onupgradeneeded: null, result: null, transaction: null, error: null }) }
    const fx = new Fixture(deadFactory)
    const started = Date.now()
    // Read per open, so the override works regardless of import order.
    globalThis.__qa28OpenTimeoutMs = 60
    try {
        const failure = await fx.open().catch(error => error)
        assert.equal(failure?.code, 'unavailable-storage', 'the silent open fails closed')
        assert.match(failure.message, /did not settle within 60ms/)
        assert.ok(Date.now() - started < 2000, 'bounded by the open timeout, not the test runner')
    } finally {
        delete globalThis.__qa28OpenTimeoutMs
    }
})

test('seam: the open bound closes a pending request whose result getter throws', async () => {
    // IndexedDB throws InvalidStateError when `result` is read on a pending
    // request. A bound that reads it would throw out of the timer instead of
    // rejecting, leaving the caller hanging - the exact native symptom.
    const pending = { onsuccess: null, onerror: null, onblocked: null,
        onupgradeneeded: null, transaction: null, error: null }
    Object.defineProperty(pending, 'result', {
        get() { throw Object.assign(new Error('called on an object on which it is not allowed'), {
            name: 'InvalidStateError' }) },
    })
    const fx = new Fixture({ open: () => pending })
    globalThis.__qa28OpenTimeoutMs = 60
    try {
        const failure = await fx.open().catch(error => error)
        assert.equal(failure?.code, 'unavailable-storage', 'the bound rejects rather than throwing')
        assert.match(failure.message, /did not settle within 60ms/)
    } finally {
        delete globalThis.__qa28OpenTimeoutMs
    }
})

test('seam: a close during an unadopted open releases the delivered handle', async () => {
    const factory = queuedFactory()
    const fx = new Fixture(factory)
    const pending = fx.open()
    // Nothing else joins this open; close() supersedes its only caller.
    await fx.close()
    const failure = await pending.catch(error => error)
    assert.equal(failure?.code, 'stale-writer', 'the superseded caller is fenced')
    // Give the adopt/close continuation its turn.
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(factory.state.live, null, 'the delivered connection was released, not leaked')
})

// A bounded open is not cancelled: Chromium can still deliver upgradeneeded
// after the caller was told it failed. That upgrade must be rolled back rather
// than committing an empty schema over the next run's data.
function lateUpgradeFactory() {
    const state = { upgradeEvents: 0, storesCreated: 0, closed: 0, puts: 0 }
    return {
        state,
        open() {
            const req = { onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null,
                transaction: null, error: null }
            const db = {
                close() { state.closed += 1 },
                createObjectStore() {
                    state.storesCreated += 1
                    return { put() { state.puts += 1; return { onsuccess: null, onerror: null } } }
                },
            }
            let aborted = false
            let ready = false
            Object.defineProperty(req, 'result', {
                configurable: true,
                get() {
                    if (!ready) throw Object.assign(new Error('not allowed'), { name: 'InvalidStateError' })
                    return db
                },
            })
            req.transaction = {
                abort() { aborted = true; try { req.onabort?.() } catch { /* reported below */ } },
                addEventListener(type, fn) {
                    if (type === 'abort') req.onabort = fn
                    if (type === 'complete') req.oncomplete = fn
                },
            }
            // Delivered strictly AFTER the caller's deadline, which a bounded
            // open does not cancel. No error precedes it: that sequence does
            // not occur natively.
            setTimeout(() => {
                state.upgradeEvents += 1
                req.onupgradeneeded?.({ oldVersion: 0, target: { result: db, transaction: req.transaction } })
                setTimeout(() => {
                    if (aborted) return
                    ready = true
                    req.oncomplete?.()
                    req.onsuccess?.()
                }, 0)
            }, 120)
            return req
        },
    }
}

test('seam: a late upgrade never commits schema or funding writes', async () => {
    const factory = lateUpgradeFactory()
    const fx = new Fixture(factory)
    globalThis.__qa28OpenTimeoutMs = 50
    try {
        const failure = await fx.open().catch(error => error)
        assert.equal(failure?.code, 'unavailable-storage', 'the bound rejected the open')
        // Let the late upgrade arrive and be rolled back.
        await new Promise(resolve => setTimeout(resolve, 250))
        assert.equal(factory.state.upgradeEvents, 1, 'the late upgrade really was delivered')
        assert.equal(factory.state.storesCreated, 0, 'no store was created after the rejection')
        assert.ok(factory.state.closed >= 1, 'the late handle was released')
    } finally {
        delete globalThis.__qa28OpenTimeoutMs
    }
})

test('seam: a late bootstrap upgrade never funds the wallet after a failed open', async () => {
    const factory = lateUpgradeFactory()
    const fx = new Fixture(factory)
    const started = Date.now()
    // The fault helper has its own deadline; shorten it so the late upgrade
    // (120ms) arrives strictly after it, as a real stalled open would.
    globalThis.__qa28BootstrapTimeoutMs = 50
    try {
        const outcome = await withTimeout(fx.setup({ balance: 101, fault: 'abort-after-put' }), 4000, 'late bootstrap')
        assert.ok(Date.now() - started < 3900, 'settled on its own bound, not the harness')
        // The helper's own envelope, not a field that never exists.
        assert.equal(outcome.result.kind, 'unknown', 'a stalled open is not a certified abort')
        assert.equal(outcome.result.code, 'timeout', 'it reports the deadline it hit')
        assert.equal(outcome.completion, undefined, 'no completion was witnessed')
        // Let the late upgrade arrive and be rolled back.
        await new Promise(resolve => setTimeout(resolve, 250))
        assert.equal(factory.state.upgradeEvents, 1, 'the late upgrade really was delivered')
        assert.equal(factory.state.puts, 0, 'no funding put was issued after the open failed')
    } finally {
        delete globalThis.__qa28BootstrapTimeoutMs
    }
})

// The shapes below model a recorded owner launch (synthetic, invented values):
// the browser process keeps a real 14-entry argv, while every zygote,
// renderer, GPU and utility process has its command line REWRITTEN by
// Chromium into a single space-delimited title string. The gate must judge
// both the same way.
const MERGED_TITLE = '/browser/chrome --type=zygote --no-zygote-sandbox --headless=new '
    + '--crashpad-handler-pid=77 --noerrdialogs --user-data-dir=/tmp/qa28-stub-profile --ozone-platform=headless'

test('sandbox gate: a merged child title without a disable flag is accepted', () => {
    assert.deepEqual(sandboxDisableArg([MERGED_TITLE]), [], 'real zygote/renderer titles must not false-reject')
    assert.deepEqual(sandboxDisableArg(['--headless=new', '--no-zygote', '--no-sandbox-report']), [],
        'near-miss flags are not the disable flag')
    assert.deepEqual(sandboxDisableArg(['--enable-no-sandbox']), [], 'a longer flag containing the token is not it')
})

test('sandbox gate: a disable flag is caught in a merged title and in a normal argv', () => {
    // The defect this closes: an exact-argument test passed this case, which is
    // a false accept in a fail-closed gate.
    assert.deepEqual(sandboxDisableArg([MERGED_TITLE + ' --no-sandbox']), ['--no-sandbox'],
        'a flag merged into a child title must be caught')
    assert.deepEqual(sandboxDisableArg([MERGED_TITLE + ' --disable-setuid-sandbox']), ['--disable-setuid-sandbox'])
    assert.deepEqual(sandboxDisableArg(['--headless=new', '--no-sandbox']), ['--no-sandbox'], 'normal argv still caught')
    assert.deepEqual(sandboxDisableArg(['--no-sandbox']), ['--no-sandbox'], 'lone argument still caught')
})

test('sandbox gate: a preserved argument whose VALUE contains the text is accepted', () => {
    // Real argv entries keep their own boundaries, so a path or value may
    // legitimately contain the literal text. Splitting every entry would fail
    // closed on a valid launch; exact equality is the only safe test here.
    assert.deepEqual(sandboxDisableArg(['--user-data-dir=/tmp/a --no-sandbox b/file', '--headless=new']), [],
        'a value containing the text is not the switch')
    assert.deepEqual(sandboxDisableArg(['--enable-features=a,--no-sandbox']), [],
        'the text inside a comma list is not the switch')
    assert.deepEqual(sandboxDisableArg([MERGED_TITLE]), [], 'a real flattened title is still accepted')
    assert.deepEqual(sandboxDisableArg([MERGED_TITLE + ' --no-sandbox']), ['--no-sandbox'],
        'and a flattened title carrying the switch is still caught')
})

// The native launcher wraps indexedDB with traceFactory to record the open and
// transaction timeline. That wrapper must not change what the fixture observes,
// or the diagnostic would be measuring its own distortion.
test('trace: wrapping the factory does not change the fixture outcome', async () => {
    const Factory = await loadIndexedDb()
    const plain = createFixture(new Factory())
    const events = []
    const traced = createFixture(traceFactory(new Factory(), e => events.push(e), 'test'))
    const a = await plain('setup', { balance: 101 })
    const b = await traced('setup', { balance: 101 })
    assert.deepEqual(b.result, a.result, 'the traced fixture reaches the same outcome')
    assert.ok(events.some(e => e.type === 'open:issued'), 'the trace actually recorded the open')
    assert.ok(events.some(e => e.type === 'open:success'), 'and its success')
    assert.ok(events.every(e => typeof e.at === 'number'), 'every event carries an order stamp')
    const at = events.map(e => e.at)
    assert.deepEqual(at, [...at].sort((x, y) => x - y), 'stamps are monotonic in emission order')
})

// The launcher injects a template string into the page. Node never parses that
// string, so a typo in it would only surface as a SyntaxError inside the
// authorized native run - the one place it cannot be debugged cheaply.
test('trace: the injected page expression parses', async () => {
    const src = await readFile(fileURLToPath(new URL('./run.mjs', import.meta.url)), 'utf8')
    const block = src.match(/const expression = `([\s\S]*?)`\n/)
    assert.ok(block, 'the launcher still builds a page expression template')
    // Render the interpolations the way bindClient does, then parse it.
    const rendered = block[1]
        .replace(/\$\{JSON\.stringify\(rec\.urls\.scenarios\)\}/g, '"/scenarios.mjs"')
        .replace(/\$\{JSON\.stringify\(tab\.targetId\)\}/g, '"T1"')
        .replace(/\$\{JSON\.stringify\(`\$\{instance\}:\$\{tabName\}`\)\}/g, '"i:t"')
    assert.ok(!rendered.includes('${'), 'every interpolation was substituted')
    assert.doesNotThrow(() => new Function('return ' + rendered), 'the page expression is valid JavaScript')
    assert.match(rendered, /m\.traceFactory\(indexedDB, emit,/, 'the traced factory is what the page installs')
})

// The bootstrap fault aborts the versionchange transaction and closes the
// handle BEFORE the open reports error. Instrumenting only on `success` missed
// exactly the close under investigation, so this pins the abort path.
test('trace: the bootstrap abort path records the abort and the close', async () => {
    const Factory = await loadIndexedDb()
    const events = []
    const call = createFixture(traceFactory(new Factory(), e => events.push(e), 'fault'))
    const out = await call('setup', { balance: 101, fault: 'abort-after-put' })
    assert.equal(out.result.code, 'explicit-abort', 'the fixture still certifies its own abort')
    const types = events.map(e => e.type)
    assert.ok(types.includes('tx:abort'), 'the aborted versionchange transaction is observed')
    assert.ok(types.includes('connection:close:call'), 'the close under investigation is observed')
    assert.ok(types.includes('connection:close:return'), 'and that it returned')
    // The close must be seen on the fault's own request, not a later one.
    const abortAt = events.findIndex(e => e.type === 'tx:abort')
    const closeAt = events.findIndex(e => e.type === 'connection:close:call')
    assert.ok(abortAt >= 0 && closeAt > abortAt, 'the close follows the abort it belongs to')
})

test('trace: bootstrap rollback reads the catalog on the original factory without another open', async () => {
    const Factory = await loadIndexedDb()
    for (const catalog of ['native', 'rejects', 'malformed', 'sparse', 'missing-version', 'invalid-version', 'present', 'unsupported']) {
        let reads = 0
        const events = []
        class ReceiverCheckedFactory extends Factory {
            async databases() {
                assert.equal(this, source, 'catalog receiver must be the underlying factory')
                reads += 1
                if (catalog === 'rejects') throw new Error('catalog unavailable')
                if (catalog === 'malformed') return [{}]
                if (catalog === 'sparse') return Array(1)
                if (catalog === 'missing-version') return [{ name: 'other' }]
                if (catalog === 'invalid-version') return [{ name: 'other', version: 1.5 }]
                if (catalog === 'present') return [{ name: DB_NAME, version: DB_VERSION }]
                return super.databases()
            }
        }
        const source = new ReceiverCheckedFactory()
        if (catalog === 'unsupported') source.databases = undefined
        const call = createFixture(traceFactory(source, event => events.push(event), 'catalog'))
        const outcome = await call('setup', { balance: 101, fault: 'abort-after-put' })
        assert.equal(outcome.result.code, 'explicit-abort', catalog)
        assert.deepEqual(outcome.snapshot, catalog === 'native'
            ? { status: 'absent', rows: [] }
            : { status: 'unobserved', rows: null, state: null }, catalog)
        assert.equal(reads, catalog === 'unsupported' ? 0 : 1, catalog)
        assert.equal(events.filter(event => event.type === 'open:issued').length, 1, catalog)
    }
})

test('trace: native wrapper installation is reported, not assumed', async () => {
    const Factory = await loadIndexedDb()
    const events = []
    const call = createFixture(traceFactory(new Factory(), e => events.push(e), 'wrap'))
    await call('setup', { balance: 101 })
    const wrapped = events.find(e => e.type === 'connection:wrapped')
    assert.ok(wrapped, 'the wrapper reports whether it installed')
    // With the real fake adapter both assignments must take; a false here would
    // mean the trace silently lost coverage rather than that Chromium refused.
    assert.equal(wrapped.transaction, true, 'transaction() was wrapped')
    assert.equal(wrapped.close, true, 'close() was wrapped')
})

test('trace: records carry the request token captured when the open was issued', async () => {
    const Factory = await loadIndexedDb()
    const events = []
    const call = createFixture(traceFactory(new Factory(), e => events.push(e), 'tok'))
    globalThis.__qa28Token = 'token-A'
    try {
        await call('setup', { balance: 101 })
    } finally {
        globalThis.__qa28Token = null
    }
    const issued = events.filter(e => e.type === 'open:issued')
    assert.ok(issued.length > 0, 'an open was issued')
    assert.ok(issued.every(e => e.token === 'token-A'), 'each open carries the token current at issue time')
})

test('trace: an oversize record is forwarded as a drop, not lost silently', async () => {
    const Factory = await loadIndexedDb()
    const events = []
    // A label long enough to push EVERY record past the 512-byte bound, so the
    // oversize path is exercised for real rather than asserted in the abstract.
    const huge = 'x'.repeat(600)
    const call = createFixture(traceFactory(new Factory(), e => events.push(e), huge))
    await call('setup', { balance: 101 })
    assert.ok(events.length > 0, 'something still reached the sink')
    assert.ok(events.every(e => e.type === 'trace:dropped'), 'every oversize record became a drop notice')
    assert.ok(events.every(e => JSON.stringify(e).length <= 512), 'the drop notice itself fits the bound')
    assert.ok(events.every(e => e.oversize > 512), 'each notice reports the size it refused')
    // Control: a short label means the same records are retained, so the test
    // would fail if the bound were rejecting everything unconditionally.
    const small = []
    const ok = createFixture(traceFactory(new Factory(), e => small.push(e), 's'))
    await ok('setup', { balance: 101 })
    assert.ok(small.some(e => e.type === 'open:success'), 'short labels are retained normally')
})

// A second setup can join an already-pending open, so its transactions run on
// the FIRST call's connection. The trace must not credit the connection's work
// to the later caller: `connectionToken` records which open produced the
// handle, while `token` is the caller live at transaction issue. Neither alone
// localizes a stall - use mode, transaction ids and ordering for that.
test('trace: transaction provenance is the connection, not just the caller', async () => {
    const Factory = await loadIndexedDb()
    const events = []
    const call = createFixture(traceFactory(new Factory(), e => events.push(e), 'prov'))
    globalThis.__qa28Token = 'call-A'
    try {
        await call('setup', { balance: 101 })
    } finally {
        globalThis.__qa28Token = 'call-B'
    }
    const txs = events.filter(e => e.type === 'tx:open')
    assert.ok(txs.length >= 2, 'the setup issued transactions')
    assert.ok(txs.every(e => 'connectionToken' in e), 'every transaction names its connection provenance')
    assert.ok(txs.every(e => e.connectionToken === 'call-A'), 'the connection was opened by the first call')
    // Every transaction also states its mode, which is what distinguishes a
    // readback stall from an open stall when tokens are ambiguous.
    assert.ok(txs.every(e => 'mode' in e), 'every transaction reports its mode')
    assert.ok(txs.some(e => e.mode === 'versionchange'), 'the upgrade transaction is distinguishable by mode')
})

// run-offline.sh only accepts a receipt that parses as a PASS, so the finished
// receipt is the run's sole acceptance witness. The writer opened
// `evidence.json` with 'w' and only then stringified the whole object, so a
// serialization failure (observed as RangeError "Invalid string length")
// truncated the receipt to zero bytes before throwing, destroying the valid
// checkpoint written a moment earlier and leaving nothing to diagnose. These
// checks drive the real writer and require the previous checkpoint to survive
// every failure, with the error reaching the caller that fails the run.
test('receipt: a failed serialization preserves the previous checkpoint', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qa28-receipt-'))
    try {
        const path = join(dir, 'evidence.json')
        assert.equal(writeReceipt(path, { status: 'RUNNING', calls: [{ kind: 'checkpoint' }] }), undefined, 'a complete receipt publishes')
        const checkpoint = await readFile(path, 'utf8')
        assert.equal(JSON.parse(checkpoint).status, 'RUNNING', 'the published receipt is the object just written')
        assert.deepEqual((await readdir(dir)).sort(), ['evidence.json'], 'publishing leaves no temp sibling behind')

        // Exactly the observed failure class: stringify throws before any file
        // is touched, so no oversized payload is allocated.
        const failing = { status: 'FAIL', failures: [{ toJSON() { throw new RangeError('Invalid string length') } }] }
        await assert.rejects(async () => writeReceipt(path, failing), error => error instanceof RangeError && /Invalid string length/.test(error.message), 'the serialization failure propagates')
        assert.equal(await readFile(path, 'utf8'), checkpoint, 'the prior checkpoint is byte-identical')
        assert.deepEqual((await readdir(dir)).sort(), ['evidence.json'], 'the failed publish leaves no temp behind')

        const circular = { status: 'FAIL' }
        circular.self = circular
        await assert.rejects(async () => writeReceipt(path, circular), TypeError, 'an unserializable receipt propagates')
        assert.equal(await readFile(path, 'utf8'), checkpoint, 'the prior checkpoint still survives')

        // Deterministic filesystem failure: the exclusive temp already exists,
        // so this call acquires nothing and must not disturb that file.
        const sentinel = `${path}.new`
        await writeFile(sentinel, 'unrelated owner', 'utf8')
        await assert.rejects(async () => writeReceipt(path, { status: 'PASS', finishedAt: new Date().toISOString() }), error => error?.code === 'EEXIST', 'an existing temp makes the publish fail closed')
        assert.equal(await readFile(path, 'utf8'), checkpoint, 'the prior checkpoint survives a filesystem failure')
        assert.equal(await readFile(sentinel, 'utf8'), 'unrelated owner', 'a temp this call did not create is never removed')
    } finally { await rm(dir, { recursive: true, force: true }) }
})

// The EEXIST check above fails at acquisition, before a single byte moves, so
// it cannot witness the failure this writer exists for: a write that dies
// after the destination has already been disturbed. This drives the real
// writer in an isolated subprocess with `node:fs` instrumented. `writeFileSync`
// is patched before run.mjs is imported and re-exported through
// syncBuiltinESMExports, so run.mjs's named import is the instrumented function
// and production code needs no injection seam. The instrumented call writes a
// real prefix into the supplied descriptor, reads that prefix back from the
// temp, and throws the sentinel; the temp is an owned sibling written with 'wx'
// and never the live receipt, so the prefix cannot reach the checkpoint. The
// live receipt is read again while the failure is still being handled, so the
// checkpoint is proven intact at the moment of the fault and not only after the
// writer's cleanup ran.
const receiptWriteFailureProbe = `
import fs, { readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const sentinel = Object.assign(new Error('qa28 injected write failure'), { code: 'EIO' })
const real = fs.writeFileSync
let writes = 0
let tempPrefix = null
fs.writeFileSync = function (file, data, options) {
    if (typeof file === 'number') {
        writes += 1
        real(file, String(data).slice(0, 48), 'utf8')
        // A writer that staged into the temp has it here; one that wrote the
        // live receipt directly has nothing to read, and the missing prefix is
        // reported rather than crashing the probe.
        try { tempPrefix = readFileSync(process.env.QA28_TEMP, 'utf8') } catch { tempPrefix = null }
        throw sentinel
    }
    return real(file, data, options)
}
syncBuiltinESMExports()
const { writeReceipt } = await import(process.env.QA28_RUN_URL)
let thrown = null
let receiptDuringFailure = null
try { writeReceipt(process.env.QA28_RECEIPT, { status: 'PASS', calls: [{ kind: 'final' }] }) }
catch (error) {
    receiptDuringFailure = readFileSync(process.env.QA28_RECEIPT, 'utf8')
    thrown = { isSentinel: error === sentinel, code: error?.code }
}
process.stdout.write(JSON.stringify({ thrown, writes, tempPrefix, receiptDuringFailure }))
`

test('receipt: a write failure after acquisition keeps the checkpoint and removes only its own temp', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qa28-receipt-write-'))
    try {
        const path = join(dir, 'evidence.json')
        assert.equal(writeReceipt(path, { status: 'RUNNING', calls: [{ kind: 'checkpoint' }] }), undefined)
        const checkpoint = await readFile(path, 'utf8')
        assert.equal(JSON.parse(checkpoint).status, 'RUNNING')

        const probe = spawnSync(process.execPath, ['--input-type=module', '--eval', receiptWriteFailureProbe], {
            encoding: 'utf8',
            env: {
                ...process.env,
                QA28_RECEIPT: path,
                QA28_TEMP: `${path}.new`,
                QA28_RUN_URL: new URL('./run.mjs', import.meta.url).href,
            },
        })
        assert.equal(probe.status, 0, `the probe must run to completion: ${probe.stderr}`)
        const report = JSON.parse(probe.stdout)
        assert.equal(report.writes, 1, 'the writer performed exactly one write call')
        assert.ok(report.tempPrefix?.length > 0, 'the failing write did reach a file')
        assert.ok(report.tempPrefix.startsWith('{\n  "status": "PASS"'), 'the staged bytes are the new receipt, written to the temp sibling')
        assert.equal(report.thrown?.isSentinel, true, 'the write failure escapes to the caller unchanged')
        assert.equal(report.thrown?.code, 'EIO', 'the caller sees the write error code')
        assert.equal(report.receiptDuringFailure, checkpoint, 'the live receipt is intact while the failure is handled')

        assert.equal(await readFile(path, 'utf8'), checkpoint, 'the previous checkpoint is byte-identical')
        assert.deepEqual(await readdir(dir), ['evidence.json'], 'the writer removed the temp it acquired')
        // The failed publish leaves no obstacle behind: the same path publishes.
        assert.equal(writeReceipt(path, { status: 'PASS' }), undefined)
        assert.equal(JSON.parse(await readFile(path, 'utf8')).status, 'PASS', 'the old checkpoint is replaced by a later complete receipt')
        assert.deepEqual(await readdir(dir), ['evidence.json'])
    } finally { await rm(dir, { recursive: true, force: true }) }
})
