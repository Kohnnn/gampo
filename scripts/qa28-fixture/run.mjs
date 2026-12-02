#!/usr/bin/env node
// QA28 V5 isolated fixture runner. Standalone Node, zero dependencies.
//
// Boundary: this process must already be inside a disposable, loopback-only
// network namespace. It fails closed before creating any artifact if that
// cannot be proven. No host browser, no real profile, no --no-sandbox, no
// listener on a live interface, no test outside the namespace.
//
// Executable fixture only (copied read-only into /fixture by run-offline.sh):
//   scenarios.mjs export createFixture(factory, onWitness = () => {})
//                  -> per-client async call(step, input = {}) -> { result, snapshot? }
//   wallet.mjs     fixture-only module dependency
//   acceptance.mjs independent driver + authoritative runAcceptance
//   manifest.json  pinned fixture contract
//
// Driver seam (verbatim, consumed exactly once by runAcceptance):
//   call(instance, tab, step, input = {}) -> { result, snapshot? }
//   restart(instance, tab, step, input) -> { witness:{type:'native-complete',...}, delivered:false }
//   reload(instance, tab)
//   quota(instance, tab, step, input) -> same envelope as call

import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
    closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync,
    readlinkSync, readSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runAcceptance, loadVectors, VECTORS } from './acceptance.mjs'

const MAX_SCALAR = 4096
const MAX_FILE = 4 << 20
const MAX_TREE = 64
const MAX_DEPTH = 3
const MAX_TERMINAL = 32768
const RUN_HARD_MS = 180000
const CDP_TIMEOUT_MS = 20000
// Real storage quota applied below the wallet's 64 MiB filler put, so the
// wallet's own transaction observes a genuine QuotaExceededError.
const QUOTA_BYTES = 32 * 1024 * 1024
const QUOTA_FILLER_BYTES = 64 * 1024 * 1024
const NAV_TIMEOUT_MS = 30000

const CHROME_VERSION_PIN = '152.0.7977.54'
const CHROME_SHA_PIN = 'fc72abf84931a440c114f5eaf216433ca9b3ea051eafa6d6c5e9423848373ccd'
const ORACLE_SHA_PIN = 'e041d75d2385b0fee6a41938f3401084c81e507f764476c931c660fa314e489f'
const DASH_SHA_PIN = '86d31f6fb799e91fa21bad341484564510ca287703a16e9e46c53338776f4f42'
const BWRAP_SHA_PIN = 'a6203eb2d9ebc2e0e9549c55cda170df85a4e269d4369db3f58dc6c2413d1ba3'
const TIMEOUT_SHA_PIN = '4fccd5b0192653a2446b745d5385ea547b78e466150e07ade9e2caff2b7f4e08'
// Wallet's real quota test performs a 64 MiB filler put inside the same

class FixtureError extends Error {}
function die(message, code = 2) {
    process.stderr.write(`[qa28-fixture] FAIL: ${message}\n`)
    const error = new FixtureError(message)
    error.exitCode = code
    throw error
}
// External dash launcher verification is always a host command outside this
// process; these pins only corroborate the retained host executable bytes.
function hostExeDigest(path) { return SHA256(boundedRead(path, { max: 1 << 20, label: `host executable ${path}` })) }
function assertHostExecutable(path, pin) {
    const got = hostExeDigest(path)
    if (got !== pin) die(`host executable digest mismatch ${path}: ${got}`)
    return got
}

const USAGE = `Usage: node /fixture/run.mjs [flags]
Env pins: CHROME_BIN, CHROME_SHA, HOST_NETNS, FIXTURE_BASE, FIXTURE_HEAD, FIXTURE_TREE, QA28_ORACLE_JSON
Defaults: --fixture-dir=/fixture --work-dir=/work --evidence-dir=/work/evidence
          --timeout-ms=150000 (hard-capped 165000 for the 180s outer budget)
Optional: --oracle= (or QA28_ORACLE_JSON; explicit pinned oracle required), --chrome-sha256=, --base-tree-sha256=, --base-head=, --reviewed-bytes-sha256=<csv>, --host-dash=, --host-bwrap=, --host-timeout=`

function envFlag(key, fallback) {
    const value = process.env[key]
    return value !== undefined && value !== '' ? value : fallback
}

function parseArgv(argv) {
    const out = Object.create(null)
    for (const arg of argv) {
        if (!arg.startsWith('--') || !arg.includes('=')) die(`bad argument: ${arg}`)
        const key = arg.slice(2, arg.indexOf('='))
        const value = arg.slice(arg.indexOf('=') + 1)
        if (out[key] !== undefined) die(`duplicate argument: --${key}`)
        if (value.length === 0 || value.length > MAX_SCALAR) die(`bad value for --${key}`)
        out[key] = value
    }
    out['chrome-bin'] ??= envFlag('CHROME_BIN', undefined)
    out['chrome-sha256'] ??= envFlag('CHROME_SHA', undefined)
    out['host-netns-inode'] ??= envFlag('HOST_NETNS', undefined)
    out['base-head'] ??= envFlag('FIXTURE_HEAD', undefined)
    out['base-tree-sha256'] ??= envFlag('FIXTURE_TREE', undefined)
    out['fixture-base'] ??= envFlag('FIXTURE_BASE', undefined)
    out.oracle ??= envFlag('QA28_ORACLE_JSON', undefined)
    out['fixture-dir'] ??= '/fixture'
    out['work-dir'] ??= '/work'
    out['evidence-dir'] ??= '/work/evidence'
    out['host-dash'] ??= '/usr/bin/dash'
    out['host-bwrap'] ??= '/usr/bin/bwrap'
    out['host-timeout'] ??= '/usr/bin/timeout'
    out['timeout-ms'] ??= '150000'
    if (out.help) die(USAGE)
    return out
}

const SHA256 = value => createHash('sha256').update(value).digest('hex')

function boundedRead(path, { max = MAX_FILE, label = path } = {}) {
    let st
    try { st = lstatSync(path) } catch { die(`${label} not accessible`) }
    if (!st.isFile()) die(`${label} must be a regular file`)
    if (st.size === 0 || st.size > max) die(`${label} size out of bounds (${st.size})`)
    const fd = openSync(path, 'r')
    try {
        const buf = Buffer.allocUnsafe(st.size + 1)
        let read = 0
        while (read < st.size) {
            const n = readSync(fd, buf, read, st.size - read, read)
            if (n <= 0) die(`${label} truncated`)
            read += n
        }
        const tail = Buffer.allocUnsafe(1)
        if (readSync(fd, tail, 0, 1, st.size) !== 0) die(`${label} grew while reading`)
        return buf.subarray(0, read)
    } finally { closeSync(fd) }
}

function isInside(child, parent) {
    const rel = relative(resolve(parent), resolve(child))
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && rel !== `.${sep}`
}

function hashTree(root, { maxFiles = MAX_TREE, maxDepth = MAX_DEPTH, maxBytes = MAX_FILE } = {}) {
    const base = resolve(root)
    const records = []
    const walk = (dir, depth) => {
        if (depth > maxDepth || records.length >= maxFiles) die(`tree too large: ${root}`)
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const path = join(dir, entry.name)
            if (entry.isSymbolicLink()) die(`symlink in pinned tree: ${path}`)
            if (entry.isDirectory()) walk(path, depth + 1)
            else if (entry.isFile()) {
                const st = lstatSync(path)
                if (st.size > maxBytes) die(`oversized file in pinned tree: ${path}`)
                records.push({ path: relative(base, path), bytes: st.size, sha256: SHA256(boundedRead(path, { max: maxBytes })) })
            } else die(`non-regular entry in pinned tree: ${path}`)
        }
    }
    walk(base, 0)
    if (records.length === 0) die(`empty pinned tree: ${root}`)
    return { files: records, treeSha256: SHA256(records.map(r => `${r.path}\0${r.sha256}\n`).join('')) }
}

function scopedEnv() {
    return { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: '/work', LANG: 'C.UTF-8', TMPDIR: '/tmp', XDG_RUNTIME_DIR: '/work' }
}

// Procfs files report size 0; boundedRead's regular/nonzero checks are wrong
// for them. Read with a capped fd read instead.
function readProc(path, max = 65536) {
    const fd = openSync(path, 'r')
    try {
        const chunks = []
        let total = 0
        while (total < max) {
            const buf = Buffer.allocUnsafe(Math.min(8192, max - total))
            const n = readSync(fd, buf, 0, buf.length, total)
            if (n <= 0) break
            chunks.push(buf.subarray(0, n))
            total += n
        }
        return Buffer.concat(chunks, total).toString('utf8')
    } finally { closeSync(fd) }
}

function readNetIds() {
    const inet = readlinkSync('/proc/self/ns/net')
    const match = /^net:\[(\d+)\]$/.exec(inet)
    if (!match) die(`unparseable current netns: ${inet}`)
    const status = readProc('/proc/self/status')
    const capEff = /^CapEff:\s*([0-9a-fA-F]+)/m.exec(status)?.[1]
    if (!capEff) die('no CapEff in /proc/self/status')
    const bits = BigInt(`0x${capEff}`)
    if ((bits & ((1n << 12n) | (1n << 13n))) !== 0n) die('CAP_NET_ADMIN/CAP_NET_RAW effective')
    return { inode: match[1], capEff, uid: process.getuid?.() }
}

function ipProof() {
    const bin = '/usr/bin/ip'
    if (!existsSync(bin)) die('/usr/bin/ip unavailable')
    const run = args => {
        const result = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 1 << 16, timeout: 5000, env: scopedEnv() })
        if (result.error || result.status !== 0) die(`ip ${args.join(' ')} failed: ${result.error || result.stderr}`)
        try { return JSON.parse(result.stdout) } catch { die(`ip ${args.join(' ')} not JSON`) }
    }
    const links = run(['-j', 'link', 'show'])
    if (!Array.isArray(links) || links.length !== 1 || links[0].ifname !== 'lo') die(`unexpected interfaces: ${JSON.stringify(links.map(l => l.ifname))}`)
    const flags = String(links[0].flags || [])
    if (!/LOOPBACK/.test(flags)) die(`lo not loopback: ${flags}`)
    // Never run `ip link set lo up` (EPERM). DOWN lo => CDP Fetch fulfilment.
    const up = /UP/.test(flags), running = /RUNNING/.test(flags)
    const routes = run(['-j', '-6', 'route', 'show'])
    if (!Array.isArray(routes)) die('ip -6 route output not an array')
    for (const row of routes) {
        const type = String(row.type || '')
        if (/unreachable|blackhole|prohibit|throw/.test(type)) continue
        const dev = row.dev || ''
        if (dev !== 'lo' || (row.dst !== '::1/128' && row.dst !== '::/128')) die(`unexpected IPv6 egress route: ${JSON.stringify(row)}`)
    }
    return { binary: bin, links, v6Routes: routes, flags, loopbackUp: up, loopbackRunning: running, fetchFulfillmentRequired: !(up && running) }
}

function routeProof() {
    const rows = readProc('/proc/net/route').split('\n').slice(1).map(l => l.trim()).filter(Boolean)
    for (const row of rows) {
        const cells = row.split(/\s+/)
        const dest = parseInt(cells[1] || '0', 16), mask = parseInt(cells[2] || '0', 16)
        if (cells[0] !== 'lo' || ((dest & mask) >>> 0) !== 0x7f000000 || mask !== 0xff000000) die(`unexpected route in /proc: ${row}`)
    }
    const v6 = readProc('/proc/net/ipv6_route').split('\n').map(l => l.trim()).filter(Boolean)
    for (const row of v6) {
        const dst = (row.split(/\s+/)[0] || '')
        if (!(dst === '00000000000000000000000000000001' || dst === '00000000000000000000000000000000')) die(`unexpected IPv6 route in /proc: ${row}`)
    }
    return { v4: rows, v6 }
}

function sandboxKernelFacts() {
    const facts = {}
    const procSys = '/proc/sys/kernel/unprivileged_userns_clone'
    if (existsSync(procSys)) facts.unprivilegedUsernsClone = readProc(procSys, 32).trim()
    const status = readProc('/proc/self/status')
    facts.selfSeccomp = status.match(/^Seccomp:\s*(\d+)/m)?.[1] ?? null
    facts.selfSeccompFilters = status.match(/^Seccomp_filters:\s*(\d+)/m)?.[1] ?? null
    facts.selfNoNewPrivs = status.match(/^NoNewPrivs:\s*(\d+)/m)?.[1] ?? null
    facts.uidMap = readProc('/proc/self/uid_map', 1024).trim()
    return facts
}

// --- CDP over pipe: NUL-terminated JSON; fd3=write, fd4=read.
class CdpPipe {
    constructor(child) {
        this.child = child
        this.pending = new Map()
        this.buffer = Buffer.alloc(0)
        this.nextId = 1
        this.events = []
        this.listeners = new Map()
        this.stderrTail = ''
        this.stdoutTail = ''
        this.responses = new Map() // exact request id -> { request, sentAt, respondedAt, result?, error? }
        this.pipeError = null
        this.sealed = false
        child.stdio[4].on('data', chunk => this._data(chunk))
        child.stdio[4].on('error', error => { this.pipeError = String(error?.code || error); this.stderrTail = `${this.stderrTail}\nPIPE ERROR ${error}`.slice(-MAX_TERMINAL) })
        child.stdio[2].on('data', chunk => { this.stderrTail = `${this.stderrTail}${chunk.toString('utf8')}`.slice(-MAX_TERMINAL) })
        child.stdio[1].on('data', chunk => { this.stdoutTail = `${this.stdoutTail}${chunk.toString('utf8')}`.slice(-MAX_TERMINAL) })
    }
    _data(chunk) {
        this.buffer = Buffer.concat([this.buffer, chunk])
        while (true) {
            const nul = this.buffer.indexOf(0)
            if (nul < 0) break
            const line = this.buffer.subarray(0, nul).toString('utf8')
            this.buffer = this.buffer.subarray(nul + 1)
            if (!line.trim()) continue
            let msg
            try { msg = JSON.parse(line) } catch { continue }
            if (msg.id !== undefined && this.pending.has(msg.id)) {
                const entry = this.pending.get(msg.id)
                this.pending.delete(msg.id)
                entry.respondedAt = new Date().toISOString()
                const tracked = this.responses.get(msg.id)
                if (tracked) {
                    tracked.respondedAt = entry.respondedAt
                    if (msg.error) tracked.error = msg.error
                    else tracked.result = msg.result
                }
                msg.error ? entry.reject(new Error(msg.error.message)) : entry.resolve(msg.result)
            } else if (msg.method) {
                this.events.push({ at: new Date().toISOString(), ...msg })
                if (this.events.length > 4096) this.events.shift()
                for (const listener of this.listeners.values()) {
                    try { listener(msg) } catch { /* fail closed in caller */ }
                }
            }
        }
    }
    onEvent(listener) {
        const id = this.nextId++
        this.listeners.set(id, listener)
        return () => this.listeners.delete(id)
    }
    // Allocate the id before writing so a caller can bind the exact request
    // token into the expression it sends.
    allocId() { return this.nextId++ }
    sendId(id, method, params = {}, sessionId) {
        if (this.sealed) return Promise.reject(new Error('CDP pipe sealed; refusing new command'))
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject, request: { id, method, sessionId: sessionId ?? null } })
            this.responses.set(id, { id, method, sessionId: sessionId ?? null, sentAt: new Date().toISOString(), respondedAt: null })
            if (this.responses.size > 4096) this.responses.delete(this.responses.keys().next().value)
            try { this.child.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0') }
            catch (error) { this.pending.delete(id); reject(error) }
        })
    }
    send(method, params = {}, sessionId) {
        return this.sendId(this.allocId(), method, params, sessionId)
    }
    heldRequest(id) { return this.responses.get(id) ?? null }
    // Exact retained records that must still exist after a clean drain.
    retainCheck(ids = this.retainedIds ?? []) {
        if (!ids.length) return { missing: [], checked: 0 }
        const missing = ids.filter(id => !this.responses.has(id))
        return { missing, checked: ids.length }
    }
    retain(id) {
        this.retainedIds ??= []
        if (Number.isSafeInteger(id) && !this.retainedIds.includes(id)) this.retainedIds.push(id)
    }
    // Only valid once the browser process is confirmed gone AND fd4 reached
    // EOF; a synthetic close may never precede real termination.
    seal() {
        if (this.pipeError) throw new Error(`CDP pipe error before seal: ${this.pipeError}`)
        if (this.buffer.length) throw new Error(`CDP pipe has a partial frame (${this.buffer.length} bytes) at EOF`)
        this.sealed = true
    }
    async close() {
        if (!this.sealed) throw new Error('CDP pipe close before confirmed exit/EOF seal')
        for (const { reject } of this.pending.values()) reject(new Error('CDP pipe closed'))
        this.pending.clear()
        try { this.child.stdio[3].end() } catch {}
    }
    tail() { return { stderr: this.stderrTail, stdout: this.stdoutTail } }
}

async function withTimeout(promise, ms, label) {
    let timer
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms) })
    try { return await Promise.race([promise, timeout]) } finally { clearTimeout(timer) }
}
// One absolute monotonic budget is shared by every CDP command before
// launchBrowser returns. Each command checks remaining time BEFORE dispatch
// and again the instant its reply settles: a ready reply can win the race
// ahead of an already-overdue timer callback, so whichever settlement wins
// (value or protocol error) is still rejected by the same clock. Expiry fails
// closed with the exact method and no further CDP traffic.
class LaunchDeadlineError extends Error {
    constructor(method, ms) {
        super(`${method} timed out after ${ms}ms`)
        this.name = 'LaunchDeadlineError'
        this.method = method
    }
}

function launchDeadline(ms = CDP_TIMEOUT_MS) {
    const start = performance.now()
    const deadline = {
        remaining(method) {
            const left = start + ms - performance.now()
            if (left <= 0) throw new LaunchDeadlineError(method, ms)
            return left
        },
        async send(cdp, method, params = {}, sessionId) {
            const left = deadline.remaining(method)
            // Take the settled OUTCOME as a value so a late rejection can
            // never become an unhandled rejection, then check the shared clock
            // once outside the race. That covers both settlement outcomes
            // identically: a value or a CDP error arriving after the deadline
            // is the named timeout, while an on-time protocol error still
            // propagates unchanged to the caller.
            const expired = { expired: true }
            const reply = cdp.send(method, params, sessionId).then(
                result => ({ ok: true, result }),
                error => ({ ok: false, error }),
            )
            let timer
            let outcome
            try {
                outcome = await Promise.race([
                    reply,
                    new Promise(resolve => { timer = setTimeout(() => resolve(expired), left) }),
                ])
            } finally { clearTimeout(timer) }
            if (outcome === expired) throw new LaunchDeadlineError(method, ms)
            deadline.remaining(method)
            if (!outcome.ok) throw outcome.error
            return outcome.result
        }
    }
    return deadline
}


// Keep one override on a fresh origin across both cuts. An override applied
// after first access can be hidden by Chromium's cached bucket headroom.
export function createQuotaDriver({ cdp, instanceOf, invoke, evidence, writeEvidence,
    matrixDeadline, commandMs = 5000, restoreMs = 10000 }) {
    const windows = new Map()
    const override = 'Storage.overrideQuotaForOrigin'
    const readback = 'Storage.getUsageAndQuota'
    const exact = usage => usage?.overrideActive === true && usage.quota === QUOTA_BYTES
    const remaining = (until, label) => {
        const ms = until - performance.now()
        if (!(ms > 0)) throw new Error(`${label} timed out`)
        return ms
    }
    const send = async (until, method, params, phase) => {
        const label = `${phase}: ${method}`
        const deadline = Math.min(until, performance.now() + commandMs)
        const left = remaining(deadline, label)
        try {
            return await withTimeout(cdp.send(method, params), left, label)
        } finally {
            remaining(deadline, label)
        }
    }
    const recordPhase = (record, phase, data = {}) => {
        record.phases.push({ phase, at: new Date().toISOString(), ...data })
    }
    const requireActive = window => {
        if (window?.state !== 'active') throw new Error('quota cut requires an active withQuota lifecycle')
        remaining(window.workUntil, 'quota lifecycle work')
    }
    return {
        assertCallAllowed(instance) {
            const window = windows.get(instance)
            if (window && window.state !== 'restored') requireActive(window)
        },
        async withQuota(instance, operation) {
            if (typeof operation !== 'function') throw new TypeError('withQuota requires an operation callback')
            assertNotShuttingDown('quota lifecycle dispatch')
            const rec = instanceOf(instance)
            if (rec.clients.size || rec.quotas.length || evidence.calls.some(call => call.instance === rec.name)
                || Object.keys(evidence.tabs).some(key => key.startsWith(`${rec.name}:`))) {
                throw new Error(`quota lifecycle requires a never-used instance/origin: ${rec.name}`)
            }
            const origin = new URL(rec.urls.root).origin
            const cleanupUntil = matrixDeadline() - 1000 // leave time for the outer verdict
            const workUntil = cleanupUntil - restoreMs
            remaining(workUntil, 'quota lifecycle work')
            const window = { state: 'applying', workUntil }
            windows.set(instance, window)
            const record = { instance: rec.name, origin, quotaSize: QUOTA_BYTES, fillerBytes: QUOTA_FILLER_BYTES, phases: [] }
            rec.quotas.push(record)
            evidence.instances[rec.name] = { ...evidence.instances[rec.name], quota: record }
            let outcome, workError
            try {
                const receipt = await send(workUntil, override, { origin, quotaSize: QUOTA_BYTES }, 'quota apply')
                const usage = await send(workUntil, readback, { origin }, 'quota apply readback')
                recordPhase(record, 'apply-before-access', { origin, receipt, usage, overrideActive: usage?.overrideActive === true })
                if (!exact(usage)) throw new Error(`quota override not active at exact 32 MiB before first access: ${JSON.stringify(usage)}`)
                writeEvidence()
                window.state = 'active'
                const left = remaining(workUntil, 'quota lifecycle work')
                outcome = await withTimeout(Promise.resolve().then(() => {
                    requireActive(window)
                    return operation({ kind: 'quota-lifecycle', instance: rec.name, origin, quotaSize: QUOTA_BYTES })
                }), left, 'quota lifecycle work')
                requireActive(window)
                recordPhase(record, 'body-complete')
            } catch (error) {
                workError = error instanceof Error ? error : new Error(String(error))
                recordPhase(record, 'work-failed', { error: String(error?.stack || error) })
            }
            // Even an unanswered apply may have taken effect. Send the reset
            // on the same pipe, then require an explicit inactive readback.
            window.state = 'restoring'
            try {
                const until = Math.min(cleanupUntil, performance.now() + restoreMs)
                recordPhase(record, 'restore-attempt')
                const receipt = await send(until, override, { origin }, 'quota restore')
                const usage = await send(until, readback, { origin }, 'quota restore readback')
                recordPhase(record, 'restore', { origin, receipt, usage, overrideActive: usage?.overrideActive ?? null })
                if (usage?.overrideActive !== false) throw new Error(`quota override not proven inactive after restore: ${JSON.stringify(usage)}`)
                writeEvidence()
            } catch (error) {
                window.state = 'failed'
                recordPhase(record, 'restore-failed', { error: String(error?.stack || error) })
                if (workError) throw new AggregateError([workError, error], `quota work and restore failed: ${workError}; ${error}`)
                throw error
            }
            window.state = workError ? 'failed' : 'restored'
            if (workError) throw workError
            return outcome
        },
        async quota(instance, tab, step, input = {}) {
            assertNotShuttingDown('quota cut dispatch')
            const window = windows.get(instance)
            requireActive(window)
            const record = instanceOf(instance).quotas.at(-1)
            const usage = await send(window.workUntil, readback, { origin: record.origin }, `quota cut ${step}`)
            requireActive(window)
            recordPhase(record, 'cut', { step, usage, overrideActive: usage?.overrideActive === true })
            if (!exact(usage)) throw new Error(`quota override not active at exact 32 MiB at cut ${step}: ${JSON.stringify(usage)}`)
            writeEvidence()
            requireActive(window)
            return invoke(instance, tab, step, { ...input, fault: 'quota' }, 'quota')
        },
    }
}

// The loader may return any structurally equal graph; object identity is not
// the contract. Object key order is irrelevant, array order is not.
function oracleVectorsMatch(a, b) {
    if (a === b) return true
    if (typeof a !== typeof b) return false
    if (a === null || b === null || typeof a === 'function') return false
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
        return a.every((value, i) => oracleVectorsMatch(value, b[i]))
    }
    if (typeof a !== 'object') return false
    const ak = Object.keys(a).sort()
    const bk = Object.keys(b).sort()
    if (ak.length !== bk.length || ak.some((k, i) => k !== bk[i])) return false
    return ak.every(k => oracleVectorsMatch(a[k], b[k]))
}

function processInfoPid(entry) {
    // CDP SystemInfo.pdl ProcessInfo field is `id` (numeric process id).
    const value = entry?.id ?? entry?.pid
    return Number.isSafeInteger(value) && value > 1 ? value : null
}

function parseProcStatus(pid) {
    const text = readProc(`/proc/${pid}/status`)
    return {
        raw: text, name: text.match(/^Name:\s*(.+)$/m)?.[1] ?? null,
        ppid: Number(text.match(/^PPid:\s*(\d+)/m)?.[1] ?? -1),
        nspid: text.match(/^NSpid:\s*(.+)$/m)?.[1]?.trim().split(/\s+/).map(Number) ?? [],
        noNewPrivs: text.match(/^NoNewPrivs:\s*(\d+)/m)?.[1] ?? null,
        seccomp: text.match(/^Seccomp:\s*(\d+)/m)?.[1] ?? null,
        seccompFilters: text.match(/^Seccomp_filters:\s*(\d+)/m)?.[1] ?? null,
    }
}

// /proc/<pid>/stat: comm is parenthesized and may contain spaces/parens, so
// fields start AFTER the final ')'. Field 3 (state), 4 (ppid), 5 (pgrp).
function procStat(pid) {
    const text = readProc(`/proc/${pid}/stat`, 16384)
    const close = text.lastIndexOf(')')
    const fields = text.slice(close + 1).trim().split(/\s+/)
    return { state: fields[0] ?? null, ppid: Number(fields[1] ?? -1), pgrp: Number(fields[2] ?? -1) }
}

function isDescendantOf(pid, ancestorPid) {
    const seen = new Set()
    let cursor = pid
    while (cursor > 1 && !seen.has(cursor)) {
        if (cursor === ancestorPid) return true
        seen.add(cursor)
        try {
            if (!existsSync(`/proc/${cursor}/status`)) return false
            const next = Number(parseProcStatus(cursor).ppid)
            if (!Number.isSafeInteger(next) || next <= 0) return false
            cursor = next
        } catch { return false }
    }
    return false
}

function readNs(pid, kind) {
    const link = readlinkSync(`/proc/${pid}/ns/${kind}`)
    const match = /^([a-z]+):\[(\d+)\]$/.exec(link)
    if (!match) die(`unparseable ${kind} namespace for pid ${pid}: ${link}`)
    return { kind: match[1], inode: match[2] }
}

// Chromium REWRITES child process titles, so /proc/<pid>/cmdline for every
// zygote, renderer, GPU and utility process is a single space-delimited string
// ("/browser/chrome --type=renderer ...") rather than one entry per argument.
// The browser process alone keeps a real argv array. An exact-argument test
// therefore passed every child even when it carried --no-sandbox, which fails
// open in a gate that is supposed to fail closed.
//
// Splitting any whitespace-bearing entry would be too broad: a correctly
// preserved argument such as "--user-data-dir=/tmp/a --no-sandbox b" is ONE
// argument whose value merely contains that text, and rejecting it would fail
// closed on a legitimate launch. So tokenise only a RECOGNISED flattened
// title - a lone entry whose first token is a chrome executable.
//
// The prefix test is a heuristic, not a guarantee: the exe check below is
// independent of the process title, so a pinned executable at a path
// containing a space ("/opt/qa browser/chrome") would pass the exe check yet
// not be recognised here. That is acceptable because the sealed launcher pins
// /browser/chrome and every recorded child title uses that prefix; a pinned
// exe with a space in its path would need this widened to compare against
// expectedExe instead of a bare basename.
const SANDBOX_DISABLE_FLAGS = Object.freeze(['--no-sandbox', '--disable-setuid-sandbox'])
function isFlattenedTitle(cmdline) {
    if (!Array.isArray(cmdline) || cmdline.length !== 1) return false
    const entry = cmdline[0]
    if (typeof entry !== 'string' || !/\s/.test(entry)) return false
    const first = entry.split(/\s+/, 1)[0]
    return /(?:^|\/)(?:chrome|chromium)$/.test(first)
}
function sandboxDisableArg(cmdline) {
    const hit = []
    const flattened = isFlattenedTitle(cmdline)
    for (const entry of Array.isArray(cmdline) ? cmdline : []) {
        if (typeof entry !== 'string') continue
        // Exact argument equality is the only safe test for a real argv.
        if (SANDBOX_DISABLE_FLAGS.includes(entry)) { hit.push(entry); continue }
        // Only a flattened title is tokenised, so "--no-sandbox" is caught
        // while "--no-sandbox-report" and "--enable-no-sandbox" are not.
        if (flattened) {
            for (const token of entry.split(/\s+/)) {
                if (SANDBOX_DISABLE_FLAGS.includes(token)) hit.push(token)
            }
        }
    }
    return hit
}
function checkSandboxFlags(pid, cmdline) {
    const hit = sandboxDisableArg(cmdline)
    if (hit.length > 0) die(`pid ${pid} launched with sandbox disabled (${hit.join(', ')})`)
}

function proofProcess(pid, type, netnsPin, hostNetnsPin, browserPgid, selfPid, expectedExe = null) {
    if (!Number.isSafeInteger(pid) || pid <= 1) die(`invalid process PID: ${pid}`)
    if (!existsSync(`/proc/${pid}`)) die(`process ${pid} disappeared before sandbox proof`)
    const status = parseProcStatus(pid)
    const stat = procStat(pid)
    const descendant = isDescendantOf(pid, selfPid)
    const inGroup = browserPgid > 1 && stat.pgrp === browserPgid
    if (!descendant && !inGroup) die(`pid ${pid} is not a descendant of runner or its browser process group`)
    const net = readNs(pid, 'net')
    let netContainment = 'equal-to-loopback-netns'
    if (net.inode !== netnsPin) {
        // A renderer may live in an even stricter (empty) nested network
        // namespace. Accept only for a proven direct descendant, never host.
        if (!descendant || (hostNetnsPin && net.inode === hostNetnsPin)) die(`pid ${pid} escaped loopback netns (${net.inode} != ${netnsPin})`)
        netContainment = 'stricter-nested-netns-in-proven-descendant'
    }
    const cmdline = readProc(`/proc/${pid}/cmdline`, 16384).split('\0').filter(Boolean)
    checkSandboxFlags(pid, cmdline)
    const exe = readlinkSync(`/proc/${pid}/exe`).replace(/\s+\(deleted\)$/, '')
    if (expectedExe && exe !== expectedExe) die(`pid ${pid} exe ${exe} != pinned chrome ${expectedExe}`)
    if (!exe.endsWith('/chrome')) die(`unexpected ${type} executable: ${exe}`)
    let pidNs = null
    try { pidNs = readNs(pid, 'pid').inode } catch { /* pid ns visibility optional; netns/sandbox proof decisive */ }
    return {
        pid, ppid: status.ppid, pgrp: stat.pgrp, nspid: status.nspid, name: status.name,
        ns: { net: net.inode, pid: pidNs }, netContainment,
        noNewPrivs: status.noNewPrivs, seccomp: status.seccomp, cmdline: cmdline.slice(0, 64), exe,
        seccompFilters: status.seccompFilters,
        descendantProof: { descendant, inGroup },
    }
}

function assertRendererSandbox(desc, facts) {
    if (desc.noNewPrivs !== '1' || desc.seccomp !== '2') die(`renderer ${desc.pid} lacks Chromium sandbox witnesses`)
    if (!desc.seccompFilters || !facts.selfSeccompFilters || Number(desc.seccompFilters) <= Number(facts.selfSeccompFilters)) {
        die(`renderer ${desc.pid} did not add a seccomp filter over the runner`)
    }
    return { ...desc, sandboxDelta: { difference: Number(desc.seccompFilters) - Number(facts.selfSeccompFilters) } }
}

// The adapter trace emits exactly these; anything else is ignored so the
// witness channel cannot be flooded by an unrelated console message.
const TRACE_WITNESS_TYPES = new Set([
    'open:issued', 'open:upgradeneeded', 'open:blocked', 'open:error', 'open:success',
    'tx:open', 'tx:complete', 'tx:abort', 'tx:upgrade',
    'connection:wrapped', 'connection:close:call', 'connection:close:return',
])
// Retain at most this many records of at most TRACE_MAX_BYTES each, which caps
// the receipt near 1 MiB before pretty-printing. The first bootstrap records
// are retained; later ones are counted as dropped.
const TRACE_MAX_RETAINED = 2048
const TRACE_MAX_BYTES = 512

class Browser {
    // `traceSink` is owned by the RUN, not by one Browser instance: a restart
    // replaces the Browser, and a per-instance array would drop the original
    // timeline the moment the replacement emitted its first event.
    constructor(child, cdp, sessionId, launch, traceSink = []) {
        Object.assign(this, { child, cdp, sessionId, launch })
        this.traceWitnesses = traceSink
        this.tabs = new Map()   // logical tab name -> { targetId, sessionId, origin }
        this.nativeCompleteWitnesses = []
        // The timeline array is the run-owned sink assigned in the constructor
        // above; a restart must not reset it.
        this.traceDropped = 0
        this._witnessOff = cdp.onEvent(msg => {
            const args = msg.params?.args
            if (!Array.isArray(args)) return
            const raw = args.map(a => a?.value ?? a?.description ?? '').join('')
            const marker = 'QA28_WITNESS '
            const at = raw.indexOf(marker)
            if (at < 0) return
            let detail = null
            try { detail = JSON.parse(raw.slice(at + marker.length)) } catch { return }
            if (detail?.type === 'native-complete') {
                this.nativeCompleteWitnesses.push({ at: new Date().toISOString(), sessionId: msg.sessionId ?? null, detail })
                return
            }
            // The page forwards an oversize drop as its own marker; count it
            // rather than dropping the notice too, or the receipt would report
            // fewer drops than actually happened.
            if (detail?.type === 'trace:dropped') {
                this.traceDropped += 1
                return
            }
            // Trace events carry their own page-side clock; keep it verbatim.
            // Only the open/transaction timeline is collected here, so a future
            // witness type cannot silently start flooding this channel.
            if (TRACE_WITNESS_TYPES.has(detail?.type)) {
                // Retain a bounded number of validated records and count what is
                // dropped, so truncation is visible in the receipt instead of
                // being mistaken for "this event never happened".
                if (this.traceWitnesses.length >= TRACE_MAX_RETAINED) {
                    this.traceDropped += 1
                    return
                }
                const record = { at: new Date().toISOString(), sessionId: msg.sessionId ?? null, detail }
                if (JSON.stringify(record).length > TRACE_MAX_BYTES) {
                    this.traceDropped += 1
                    return
                }
                this.traceWitnesses.push(record)
            }
        })
    }
    terminal() { return this.cdp.tail() }
    send(method, params = {}, sessionId = this.sessionId) { return this.cdp.send(method, params, sessionId) }
    // Fire the exact Runtime.evaluate under an explicit CDP id (preallocated
    // when the caller must bind the token into the expression itself).
    evalTracked(expression, sessionId = this.sessionId, id = null) {
        const requestId = id ?? this.cdp.allocId()
        const promise = this.cdp.sendId(requestId, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
        return { id: requestId, promise }
    }
    async eval(expression, sessionId = this.sessionId) {
        const out = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
        if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text)
        return out.result.value
    }
    async enableTarget(sessionId, send = this.send.bind(this)) {
        await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sessionId)
        for (const method of ['Page.enable', 'Runtime.enable']) await send(method, {}, sessionId)
    }
    async newTab(name) {
        // about:blank target; Fetch installed before any real navigation.
        const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' })
        const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true })
        await this.enableTarget(sessionId)
        const tab = { name, targetId, sessionId, origin: null }
        this.tabs.set(name, tab)
        return tab
    }
    async navigate(tab, url, readyExpression = null) {
        assertNotShuttingDown('navigation start')
        tab.origin = url // Bind Fetch before issuing the intercepted navigation.
        const navigation = await this.send('Page.navigate', { url }, tab.sessionId)
        assertNotShuttingDown('navigation after Page.navigate')
        if (navigation.errorText) die(`navigation failed: ${navigation.errorText}`)
        const deadline = Date.now() + NAV_TIMEOUT_MS
        while (Date.now() < deadline) {
            // Poll can otherwise retry a swallowed close until the 30 s
            // navigation deadline, beyond the 15 s shutdown join.
            assertNotShuttingDown('navigation readiness poll')
            const observed = await this.eval(`({ href: location.href, ready: document.readyState })`, tab.sessionId).catch(() => null)
            assertNotShuttingDown('navigation after readiness evaluation')
            if (observed?.href === url && observed?.ready === 'complete') {
                if (readyExpression) {
                    const ready = await this.eval(readyExpression, tab.sessionId).catch(() => false)
                    assertNotShuttingDown('navigation after readyExpression')
                    if (!ready) {
                        await new Promise(r => setTimeout(r, 25))
                        assertNotShuttingDown('navigation after poll delay')
                        continue
                    }
                }
                tab.observedHref = observed.href
                return
            }
            await new Promise(r => setTimeout(r, 25))
            assertNotShuttingDown('navigation after poll delay')
        }
        throw new Error(`page not ready at exact URL: ${url} (last observed ${JSON.stringify(tab.observedHref ?? null)})`)
    }
    async callClient(tab, expression) { return this.eval(expression, tab.sessionId) }
}

// Startup must not depend on a snapshot of page targets: CDP can answer
// Target.getTargets before any page exists. Create the initial tab explicitly
// on the ROOT pipe, attach it with flatten, construct and register the one
// real Browser BEFORE enabling, then register the ready tab. Every command
// shares one absolute launch budget checked before dispatch.
async function createInitialBrowser(child, cdp, launch, deadline, traceSink = []) {
    const { targetId } = await deadline.send(cdp, 'Target.createTarget', { url: 'about:blank' })
    if (!targetId) throw new Error('Target.createTarget returned no targetId')
    const { sessionId } = await deadline.send(cdp, 'Target.attachToTarget', { targetId, flatten: true })
    if (!sessionId) throw new Error('Target.attachToTarget returned no sessionId')
    const browser = new Browser(child, cdp, sessionId, launch, traceSink)
    registerBrowser(browser)
    const send = (method, params = {}, sid = sessionId) => deadline.send(cdp, method, params, sid)
    await browser.enableTarget(sessionId, send)
    browser.tabs.set('initial', { name: 'initial', targetId, sessionId, origin: null })
    return browser
}

function buildLaunchArgv(cfg, profile) {
    return [
        '--headless=new', '--remote-debugging-pipe', '--disable-gpu', '--no-first-run',
        '--no-default-browser-check', '--disable-background-networking',
        '--disable-component-update', '--disable-sync', '--metrics-recording-only',
        '--disable-features=Translate,MediaRouter,OptimizationHints', '--no-proxy-server',
        `--user-data-dir=${profile}`, 'about:blank',
    ]
}

async function launchBrowser(cfg, profile, pin, selfNetns, spawnBrowser = spawn, deadlineMs = CDP_TIMEOUT_MS, traceSink = []) {
    assertNotShuttingDown('browser launch')
    const facts = sandboxKernelFacts()
    const argv = buildLaunchArgv(cfg, profile)
    const env = scopedEnv()
    const child = spawnBrowser(cfg['chrome-bin'], argv, { stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'], env, detached: true, cwd: cfg['work-dir'] })
    if (!child.pid) throw new Error('browser process did not spawn')
    const cdp = new CdpPipe(child)
    const terminal = () => cdp.tail()
    registerBrowser({ child, cdp, terminal })
    const deadline = launchDeadline(deadlineMs)
    try {
        const browser = await createInitialBrowser(child, cdp, { executable: cfg['chrome-bin'], argv, cwd: cfg['work-dir'], env, pidField: null }, deadline, traceSink)
        const { sessionId } = browser
        const info = await deadline.send(cdp, 'SystemInfo.getProcessInfo').catch(cause => {
            if (cause instanceof LaunchDeadlineError) throw cause
            return null
        })
        const browserProc = (info?.processInfo || []).find(p => p.type === 'browser' && processInfoPid(p) !== null)
        const browserPid = browserProc ? processInfoPid(browserProc) : child.pid
        if (browserPid !== child.pid) die(`CDP browser pid ${browserPid} != spawned pid ${child.pid}`)
        const hostPin = /^(?:net:\[)?(\d+)(?:\])?$/.exec(String(cfg['host-netns-inode'] || '').trim())?.[1] ?? null
        const expectedExe = cfg['chrome-bin']
        const browserProof = proofProcess(browserPid, 'browser', pin, hostPin, child.pid, process.pid, expectedExe)
        browser.launch.pidField = browserPid

        // Corroborate with chrome://sandbox when available; never synthesize.
        let sandboxPage = null
        try {
            const { targetId } = await deadline.send(cdp, 'Target.createTarget', { url: 'chrome://sandbox' })
            const attached = await deadline.send(cdp, 'Target.attachToTarget', { targetId, flatten: true }).then(r => r.sessionId)
            const text = await deadline.send(cdp, 'Runtime.evaluate', { expression: 'document.body ? document.body.innerText : ""', returnByValue: true }, attached)
            sandboxPage = String(text.result?.value || '').slice(0, 16384)
            await deadline.send(cdp, 'Target.closeTarget', { targetId })
        } catch (cause) {
            if (cause instanceof LaunchDeadlineError) throw cause
            sandboxPage = null
        }

        // Require an observed renderer (not merely an unloaded blank tab).
        const all = Array.isArray(info?.processInfo) ? info.processInfo : []
        const renderers = [], zygotes = [], others = []
        for (const proc of all) {
            const pid = processInfoPid(proc)
            if (pid === null) continue
            const desc = proofProcess(pid, proc.type, pin, hostPin, child.pid, process.pid, expectedExe)
            if (proc.type === 'renderer') renderers.push(assertRendererSandbox(desc, facts))
            else if (proc.type === 'zygote') zygotes.push(desc)
            else others.push(desc)
        }
        if (renderers.length === 0) {
            // Force a real renderer by navigating to a pinned synthetic page
            // and re-reading process info before failing closed. Both waits
            // share the same absolute launch deadline.
            await deadline.send(cdp, 'Page.navigate', { url: 'about:blank' }, sessionId).catch(cause => {
                if (cause instanceof LaunchDeadlineError) throw cause
                return {}
            })
            const retry = await deadline.send(cdp, 'SystemInfo.getProcessInfo').catch(cause => {
                if (cause instanceof LaunchDeadlineError) throw cause
                return null
            })
            for (const proc of Array.isArray(retry?.processInfo) ? retry.processInfo : []) {
                const pid = processInfoPid(proc)
                if (pid !== null && proc.type === 'renderer') {
                    const desc = proofProcess(pid, 'renderer', pin, hostPin, child.pid, process.pid, expectedExe)
                    if (!renderers.some(r => r.pid === pid)) renderers.push(assertRendererSandbox(desc, facts))
                }
            }
        }
        if (renderers.length === 0) die('no observed renderer process to prove sandbox')
        // Bounded /proc scan records zygote descendants opportunistically only.
        const procScan = { scanned: 0, zygotes: [] }
        try {
            for (const entry of readdirSync('/proc', { withFileTypes: true })) {
                if (procScan.scanned >= 512 || !entry.isDirectory() || !/^\d+$/.test(entry.name)) continue
                procScan.scanned += 1
                const pid = Number(entry.name)
                if (pid === process.pid || pid === child.pid) continue
                try {
                    const status = parseProcStatus(pid)
                    if (status.ppid !== child.pid && !status.nspid.includes(child.pid)) continue
                    if (!String(status.name || '').startsWith('chrome')) continue
                    const desc = proofProcess(pid, 'proc-zygote', pin, hostPin, child.pid, process.pid, expectedExe)
                    if (!zygotes.some(z => z.pid === pid)) { zygotes.push(desc); procScan.zygotes.push({ pid, name: desc.name, seccomp: desc.seccomp, noNewPrivs: desc.noNewPrivs }) }
                } catch { /* transient */ }
            }
        } catch { /* CDP-derived proof only */ }
        browser.proof = {
            kernelFacts: facts, chromeSandboxText: sandboxPage, browser: browserProof,
            renderers, zygotes, others, procScan, netnsPin: pin, selfNetns,
            descendantRule: 'PPid chain to runner or browser process-group membership; netns equal to loopback pin or stricter nested namespace in proven descendant',
            enablementDifferenceAvailable: renderers.every(r => r.sandboxDelta.difference !== null),
        }
        return browser
    } catch (error) {
        const terminalText = terminal()
        process.stderr.write(`[qa28-fixture] launch failure terminal tail: ${JSON.stringify(terminalText).slice(-MAX_TERMINAL)}\n`)
        const owned = [...browserRegistry].find(b => b.child === child) ?? null
        await teardownFor(child, { killed: [], terminal: terminalText }, false, owned)
        throw error
    }
}

const browserRegistry = new Set()
const registryTasks = new Set()

function registerBrowser(browser) {
    if (!browser?.child?.pid) throw new Error('cannot register browser without pid')
    // One owned handle per ChildProcess identity: a later real Browser with
    // its witness handler replaces the early launch placeholder.
    for (const held of browserRegistry) if (held !== browser && held.child === browser.child) browserRegistry.delete(held)
    browserRegistry.add(browser)
    return browser
}

function trackRegistryTask(promise) {
    const task = Promise.resolve(promise)
    registryTasks.add(task)
    task.finally(() => registryTasks.delete(task)).catch(() => {})
    return task
}

function waitChildExit(child, ms) {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true)
    return new Promise(resolve => {
        const timer = setTimeout(() => { cleanup(); resolve(false) }, ms)
        const done = () => { cleanup(); resolve(true) }
        const cleanup = () => { clearTimeout(timer); child.off('exit', done); child.off('close', done) }
        child.once('exit', done)
        child.once('close', done)
    })
}

// Single signal seam for every owned process group. Production always sends
// the real signal; tests inject a recorder so they can never touch an
// unowned host process group.
let signalGroup = (pid, signal) => process.kill(-pid, signal)
function setSignalGroup(fn) {
    if (typeof fn !== 'function') throw new Error('signal seam must be a function')
    signalGroup = fn
}
// EOF means a real readable 'end'. Check readableEnded FIRST: a real Node
// stream is commonly destroyed automatically right after a genuine end, and
// that is still EOF. A missing stream, a stream that never ended, a bare
// 'close', or a stream 'error' is never EOF.
function waitStreamEnd(stream, ms) {
    if (!stream) return Promise.resolve(false)
    if (stream.readableEnded === true) return Promise.resolve(true)
    if (stream.destroyed) return Promise.resolve(false)
    return new Promise(resolve => {
        const timer = setTimeout(() => { cleanup(); resolve(false) }, ms)
        const end = () => { cleanup(); resolve(true) }
        const lost = () => { cleanup(); resolve(false) }
        const cleanup = () => {
            clearTimeout(timer)
            stream.off('end', end); stream.off('close', lost); stream.off('error', lost)
        }
        stream.once('end', end)
        stream.once('close', lost)
        stream.once('error', lost)
    })
}

// One drain per ChildProcess, keyed by process object identity (never PID: a
// recycled PID would alias a different child). Every call site — launch
// failure, restart, shutdown — shares this, so no second drain can start.
const teardowns = new Map()

// Late-bind the real browser/CDP onto the drain holder. Unregistered callers
// may reach teardown before the browser object exists; when any caller later
// supplies it, the drain still sees the real pipe for seal/close.
function bindBrowser(holder, browser) {
    if (!holder || !browser) return
    holder.cdp ??= browser.cdp ?? null
    holder.terminal ??= browser.terminal ?? null
    holder._witnessOff ??= browser._witnessOff ?? null
}

function flushKillRecords(entry, evidence) {
    if (!entry || !entry.records || !evidence) return
    evidence.killed ??= []
    for (const record of entry.records) {
        if (!evidence.killed.includes(record)) evidence.killed.push(record)
    }
}

function teardownFor(child, evidence, requireCrash = false, browserHandle = null) {
    if (!child) return Promise.resolve({ tornDown: false })
    let entry = teardowns.get(child)
    if (entry) {
        // A relaxed drain cannot stand in for strict restart evidence.
        if (requireCrash && entry.requireCrash !== true) {
            die('strict restart teardown refused: a relaxed teardown already owns this child')
        }
        if (requireCrash) entry.requireCrash = true
        bindBrowser(entry.holder, browserHandle)
        if (evidence) entry.evidences.add(evidence)
        return entry.promise.then(records => {
            for (const ev of entry.evidences) flushKillRecords(entry, ev)
            return { tornDown: true, records }
        })
    }
    const known = browserHandle ?? [...browserRegistry].find(b => b.child === child) ?? null
    const holder = { child, cdp: null, terminal: null, _witnessOff: null }
    bindBrowser(holder, known)
    entry = {
        holder, requireCrash,
        evidences: new Set(evidence ? [evidence] : []),
        records: null, promise: null,
    }
    entry.promise = drainChild(holder, { killed: [] }, requireCrash || known?.requireCrash === true)
        .then(records => { entry.records = records; return records })
    teardowns.set(child, entry)
    return entry.promise.then(records => {
        for (const ev of entry.evidences) flushKillRecords(entry, ev)
        return { tornDown: true, records }
    })
}

async function killBrowser(browser, evidence, requireCrash = false) {
    if (!browser?.child) return
    if (requireCrash && (browser.child.exitCode !== null || browser.child.signalCode !== null)) {
        die('browser exited before the requested interruption')
    }
    return teardownFor(browser.child, evidence, requireCrash, browser)
}

async function drainChild(browser, evidence, requireCrash = false) {
    if (!browser) return
    const { child } = browser
    const pid = child.pid
    const exited = () => child.exitCode !== null || child.signalCode !== null
    if (requireCrash && exited()) die('browser exited before the requested interruption')
    if (!exited()) {
        try { signalGroup(pid, 'SIGKILL') } catch (error) {
            if (error.code !== 'ESRCH') throw error
        }
    }
    const childExited = await waitChildExit(child, 5000)
    const deadline = Date.now() + 5000
    let survivors
    do {
        survivors = readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(name => {
            try {
                const info = procStat(Number(name))
                return info.pgrp === pid && info.state !== 'Z' ? [name] : []
            } catch (error) {
                if (error.code === 'ENOENT' || error.code === 'ESRCH') return []
                throw error
            }
        })
        if (childExited && survivors.length === 0) break
        await new Promise(r => setTimeout(r, 25))
    } while (Date.now() < deadline)
    if (!childExited || survivors.length) die(`browser group shutdown not observed: ${pid}; alive=${survivors}`)
    if (requireCrash && child.signalCode !== 'SIGKILL') die(`expected SIGKILL exit, observed ${child.signalCode ?? child.exitCode}`)
    const [stdoutEnd, stderrEnd, pipeEnd] = await Promise.all([
        waitStreamEnd(child.stdio[1], 5000),
        waitStreamEnd(child.stdio[2], 5000),
        waitStreamEnd(child.stdio[4], 5000),
    ])
    if (!stdoutEnd || !stderrEnd || !pipeEnd) die(`browser fd EOF not observed: ${pid}`)
    // A clean drain must still retain the exact request record; if it vanished
    // the pipe accounting is untrustworthy and non-delivery cannot be proven.
    const retained = browser.cdp?.retainCheck?.()
    if (retained && retained.missing.length) {
        die(`request record missing after drain: ${JSON.stringify(retained.missing)}`)
    }
    // EOF is only meaningful if the pipe never errored and no partial frame
    // was left behind; seal then performs the synthetic close.
    browser.cdp?.seal?.()
    await browser.cdp?.close()
    if (browser._witnessOff) browser._witnessOff()
    const terminalTail = browser.terminal?.() ?? browser.cdp?.tail() ?? null
    for (const entry of browserRegistry) if (entry.child === child) browserRegistry.delete(entry)
    const record = { pid, pgid: pid, signal: child.signalCode, code: child.exitCode,
        exitObserved: true, stdoutEof: stdoutEnd, stderrEof: stderrEnd, pipeEof: pipeEnd,
        liveGroupMembers: survivors, terminalTail, at: new Date().toISOString() }
    evidence.killed.push(record)
    return [record]
}

// Set synchronously by shutdownAll before its first await: any later launch
// or dispatch sees it and refuses, so nothing new outlives the cleanup pass.
let shuttingDown = false
const SHUTDOWN_JOIN_MS = 15000

function isShuttingDown() { return shuttingDown }
function assertNotShuttingDown(what) {
    if (shuttingDown) throw new Error(`refusing ${what}: runner is shutting down`)
}



async function shutdownAll(evidence) {
    shuttingDown = true
    const owned = [...browserRegistry]
    const pending = [...registryTasks]
    evidence.cleanup = { ownedProcesses: owned.map(b => b.child.pid), pendingTasks: pending.length }
    // Teardown owned processes FIRST, draining and closing their CDP. Blocked
    // tasks may be waiting on a response that only arrives on drain/close, so
    // joining them before teardown would deadlock until the join deadline.
    const teardownResults = await Promise.allSettled(owned.map(b => teardownFor(b.child, evidence, false, b)))
    const teardownErrors = teardownResults.filter(r => r.status === 'rejected')
        .map(r => String(r.reason?.message || r.reason))
    if (teardownErrors.length) {
        evidence.failures.push({ step: 'cleanup-teardown', message: teardownErrors.join('; ') })
    }
    let joined = true
    if (pending.length) {
        const all = Promise.allSettled(pending)
        joined = await withTimeout(all.then(() => true), SHUTDOWN_JOIN_MS, 'join pending tasks').catch(() => false)
    }
    const survivors = []
    for (const b of owned) {
        const pid = b.child.pid
        for (const name of readdirSync('/proc')) {
            if (!/^\d+$/.test(name)) continue
            try {
                const info = procStat(Number(name))
                if (info.pgrp === pid && info.state !== 'Z') survivors.push({ pid: Number(name), pgid: pid })
            } catch { /* exited */ }
        }
    }
    evidence.cleanup.joined = joined
    evidence.cleanup.groupSurvivors = survivors
    evidence.cleanup.teardowns = owned.map(b => b.child.pid)
    if (!joined) throw new Error(`pending work did not join within ${SHUTDOWN_JOIN_MS}ms: ${JSON.stringify(evidence.cleanup)}`)
    if (survivors.length || browserRegistry.size || registryTasks.size) {
        throw new Error(`owned browser shutdown not proven: ${JSON.stringify(evidence.cleanup)}`)
    }
    return true
}

// Production PASS barrier: one recorded failure, an explicit FAIL, or a
// nonzero exit status can never be reported as PASS. Mutates the exit code so
// no caller can diverge from the returned status.
function finalizeStatus(evidence) {
    if (evidence.failures.length > 0 || evidence.status === 'FAIL' || process.exitCode) {
        evidence.status = 'FAIL'
        if (!process.exitCode) process.exitCode = 1
    }
    return evidence.status
}

// Serialize the receipt, then publish it. The writer used to open
// `evidence.json` with 'w' and only then stringify the whole object, so a
// serialization failure (observed as RangeError "Invalid string length")
// truncated the receipt to zero bytes before the throw, destroying the
// checkpoint a moment earlier had written. Serialize before touching the
// filesystem, write an exclusively created sibling, and rename it into place:
// the previous receipt is replaced only by a complete new one. Errors throw, so
// the existing fatal path owns reporting.
function writeReceipt(path, evidence) {
    const serialized = JSON.stringify(evidence, null, 2) + '\n'
    const temp = `${path}.new`
    // Acquire the temp exclusively before entering the cleanup path: a failed
    // open means this call created nothing, so there is nothing to remove and
    // the previous receipt stays untouched.
    const fd = openSync(temp, 'wx', 0o600)
    try {
        try { writeFileSync(fd, serialized, 'utf8') } finally { closeSync(fd) }
        renameSync(temp, path)
    } catch (cause) {
        // Only reached for a temp this call acquired.
        try { rmSync(temp, { force: true }) } catch {}
        throw cause
    }
}

function resourceSample() {
    const status = parseProcStatus(process.pid)
    const rssKb = Number(status.raw.match(/^VmRSS:\s*(\d+)\s*kB/m)?.[1] ?? 0)
    return { at: new Date().toISOString(), pid: process.pid, rssKb, uptimeSec: Number(process.uptime().toFixed(3)) }
}

async function main() {
    const startedMs = Date.now()
    const cfg = parseArgv(process.argv.slice(2))
    const required = ['host-netns-inode', 'chrome-sha256', 'base-tree-sha256', 'base-head', 'fixture-dir', 'chrome-bin', 'work-dir', 'evidence-dir', 'oracle']
    for (const key of required) if (!cfg[key]) die(`missing --${key} (or env equivalent)`)
    if (process.getuid?.() === 0) die('UID 0 forbidden')
    if (!isAbsolute(cfg['chrome-bin'])) die('chrome-bin must be absolute')
    for (const key of ['fixture-dir', 'work-dir', 'evidence-dir']) if (!isAbsolute(cfg[key])) die(`--${key} must be absolute`)
    if (!isAbsolute(cfg.oracle)) die('--oracle must be absolute')
    const oracleBytes = boundedRead(cfg.oracle, { max: 1 << 18, label: 'oracle' })
    const oracleSha = SHA256(oracleBytes)
    if (oracleSha !== ORACLE_SHA_PIN) die(`oracle SHA mismatch: ${oracleSha}`)
    let vectors
    try {
        vectors = await loadVectors(cfg.oracle)
        if (!vectors || !oracleVectorsMatch(vectors, VECTORS)) die('pinned oracle vectors not bound')
    } catch (cause) { die(`oracle rejected: ${String(cause?.message || cause)}`) }
    // Namespace proof BEFORE any directory or artifact is created.
    const net = readNetIds()
    const selfNetns = net.inode
    const pin = /^(?:net:\[)?(\d+)(?:\])?$/.exec(cfg['host-netns-inode'].trim())?.[1]
    if (!pin) die('bad HOST_NETNS pin')
    if (net.inode === pin) die('still in host network namespace')
    const ip = ipProof()
    const preflight = { uid: net.uid, currentNetns: net.inode, hostNetnsPin: pin, capEff: net.capEff, ip, procRoutes: routeProof(), fetchFulfillmentRequired: ip.fetchFulfillmentRequired }

    if (!/^[0-9a-f]{64}$/.test(cfg['chrome-sha256']) || cfg['chrome-sha256'] !== CHROME_SHA_PIN) die('CHROME_SHA does not match pinned 152.0.7977.54 digest')
    if (!/^[0-9a-f]{40}$/.test(cfg['base-tree-sha256'])) die('bad FIXTURE_TREE (must be 40-byte Git object id)')
    if (!/^[0-9a-f]{40}$/.test(cfg['base-head'])) die('bad FIXTURE_HEAD (must be 40-byte Git object id)')
    const chromeBytes = boundedRead(cfg['chrome-bin'], { max: 1 << 30, label: 'chrome binary' })
    const chromeSha = SHA256(chromeBytes)
    if (chromeSha !== cfg['chrome-sha256']) die(`chrome SHA mismatch: ${chromeSha}`)
    const hostExeDigests = {
        dash: assertHostExecutable(cfg['host-dash'], DASH_SHA_PIN),
        bwrap: assertHostExecutable(cfg['host-bwrap'], BWRAP_SHA_PIN),
        timeout: assertHostExecutable(cfg['host-timeout'], TIMEOUT_SHA_PIN),
    }
    let timeoutMs = Number(cfg['timeout-ms'])
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 10000) die('bad timeout-ms')
    timeoutMs = Math.min(timeoutMs, 165000)

    const fixtureHash = hashTree(cfg['fixture-dir'])
    const manifestBytes = boundedRead(join(cfg['fixture-dir'], 'manifest.json'), { max: 1 << 18, label: 'manifest' })
    let manifest
    try { manifest = JSON.parse(manifestBytes.toString('utf8')) } catch { die('manifest not JSON') }
    if (manifest.environment?.browserLaunch !== false || manifest.environment?.server !== false) die('manifest does not match dependency-free fixture contract')
    mkdirSync(cfg['work-dir'], { recursive: true, mode: 0o700 })
    mkdirSync(cfg['evidence-dir'], { recursive: true, mode: 0o700 })
    const runId = `qa28-${Date.now()}-${randomBytes(6).toString('hex')}`
    const evidenceDir = join(cfg['evidence-dir'], runId)
    if (existsSync(evidenceDir)) die('evidence dir collision')
    mkdirSync(evidenceDir, { recursive: false, mode: 0o700 })
    const profile = join(cfg['work-dir'], `${runId}-profile`)
    if (existsSync(profile)) die('profile collision')
    mkdirSync(profile, { recursive: false, mode: 0o700 })

    // One timeline for the whole run. A restart replaces the Browser but must
    // not discard what the original bootstrap recorded.
    const nativeOpenTrace = []
    let droppedTraceEvents = 0
    const evidence = {
        runId, startedAt: new Date(startedMs).toISOString(), status: 'RUNNING', preflight,
        pins: {
            chrome: { path: cfg['chrome-bin'], versionPin: CHROME_VERSION_PIN, sha256: chromeSha, bytes: chromeBytes.length },
            base: { head: cfg['base-head'], treeSha256: cfg['base-tree-sha256'], baseSha256: cfg['fixture-base'] || null },
            fixture: fixtureHash, manifest: { sha256: SHA256(manifestBytes), bytes: manifestBytes.length }, timeoutMs,
            hostExecutables: hostExeDigests,
            oracle: { path: cfg.oracle, sha256: oracleSha, bytes: oracleBytes.length },
        },
        servedBytes: {}, instances: {}, tabs: {}, calls: [], launches: [], killed: [], failures: [], witnesses: [],
        resourceBounds: { runHardMs: RUN_HARD_MS, stepTimeoutMs: timeoutMs, maxTerminalChars: MAX_TERMINAL, quotaBytes: QUOTA_BYTES, walletFillerBytes: QUOTA_FILLER_BYTES },
        terminal: { stderr: '', stdout: '' }, resourceSamples: [resourceSample()],
    }
    const writeEvidence = () => {
        // Always the run-owned array. It is the same object the live Browser
        // appends to, so a restart cannot replace the original timeline, and a
        // truncated run still carries the records it did collect.
        evidence.nativeOpenTrace = nativeOpenTrace
        // The live Browser counts what it dropped; a replaced Browser's count is
        // folded in when its replacement is launched.
        evidence.nativeOpenTraceDropped = droppedTraceEvents + (browser?.traceDropped ?? 0)

        writeReceipt(join(evidenceDir, 'evidence.json'), evidence)
    }

    let browser = null
    const hardUntil = performance.now() + RUN_HARD_MS
    const hardTimer = setTimeout(() => {
        evidence.failures.push({ step: 'runner', message: `run-wide hard timeout ${RUN_HARD_MS}ms exceeded` })
        if (browser?.child?.pid) { try { signalGroup(browser.child.pid, 'SIGKILL') } catch {} }
        process.exitCode = 1
    }, RUN_HARD_MS)

    try {
        const files = {
            '/scenarios.mjs': boundedRead(join(cfg['fixture-dir'], 'scenarios.mjs'), { max: 1 << 18, label: 'scenarios.mjs' }),
            '/wallet.mjs': boundedRead(join(cfg['fixture-dir'], 'wallet.mjs'), { max: 1 << 18, label: 'wallet.mjs' }),
        }
        for (const [path, bytes] of Object.entries(files)) evidence.servedBytes[path] = { sha256: SHA256(bytes), bytes: bytes.length }

        const reviewedPins = cfg['reviewed-bytes-sha256'] ? String(cfg['reviewed-bytes-sha256']).split(',').map(v => v.trim()).filter(Boolean) : []
        evidence.reviewedBytePins = reviewedPins
        if (reviewedPins.length && !reviewedPins.every(pin => Object.values(evidence.servedBytes).some(v => v.sha256 === pin))) die('served bytes do not match reviewed pins')

        // Fresh real origin per instance: distinct high loopback ports, each
        // with root '/' and absolute module imports. No OS listener; CDP
        // Fetch fulfils before any socket is opened (loopback may be DOWN).
        const exactUrls = new Map()
        const instances = new Map()
        const usedPorts = new Set()
        const makeInstance = name => {
            if (instances.has(name)) die(`instance already exists: ${name}`)
            let port
            do { port = 20000 + Math.floor(Math.random() * 40000) } while (usedPorts.has(port))
            usedPorts.add(port)
            const root = `http://127.0.0.1:${port}/`
            const origin = new URL(root).origin
            const urls = { root, scenarios: `${origin}/scenarios.mjs`, wallet: `${origin}/wallet.mjs` }
            for (const [url, body] of [[urls.root, null], [urls.scenarios, files['/scenarios.mjs']], [urls.wallet, files['/wallet.mjs']]]) {
                if (exactUrls.has(url)) die(`origin url collision: ${url}`)
                exactUrls.set(url, { body, contentType: body === null ? 'text/html; charset=utf-8' : 'text/javascript', origin })
                evidence.servedBytes[`${url}@${name}`] = body ? { sha256: SHA256(body), bytes: body.length } : { root: true }
            }
            const record = { name, origin, urls, clients: new Map(), quotas: [] }
            instances.set(name, record)
            evidence.instances[name] = { origin, urls }
            return record
        }
        const instanceOf = name => instances.get(name) ?? makeInstance(name)
        const tabOf = (instance, name) => {
            const tab = instance.clients.get(name) ?? browser?.tabs.get(name)
            if (!tab) die(`unknown tab ${name} in instance ${instance.name}`)
            return tab
        }

        browser = await launchBrowser(cfg, profile, pin, selfNetns, spawn, CDP_TIMEOUT_MS, nativeOpenTrace)
        evidence.launches.push({ pid: browser.child.pid, ...browser.proof, launch: browser.launch })

        // Fetch handler attached BEFORE first navigation on every target.
        // For flattened sessions the target's sessionId is msg.sessionId.
        let fulfilled = 0, denied = 0
        let offFetch = null
        const installFetchHandler = () => {
            if (offFetch) offFetch()
            offFetch = browser.cdp.onEvent(async msg => {
                if (msg.method !== 'Fetch.requestPaused') return
                const sessionId = msg.sessionId
                const { requestId, request } = msg.params || {}
                const url = request?.url || ''
                // Validate that this session belongs to a known target and
                // that the request origin matches that target's bound origin.
                const boundTab = [...browser.tabs.values()].find(tab => tab.sessionId === sessionId)
                const requestOrigin = (() => { try { return new URL(url).origin } catch { return null } })()
                const originMatches = boundTab && boundTab.origin && requestOrigin === new URL(boundTab.origin).origin
                if (!boundTab || !originMatches) {
                    denied += 1
                    evidence.witnesses.push({ type: 'fetch-denied-origin', sessionId, url: url.slice(0, 512), boundOrigin: boundTab?.origin ?? null, requestOrigin, at: new Date().toISOString() })
                    try { await browser.cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId) } catch {}
                    return
                }
                const allowed = exactUrls.get(url)
                if (!allowed) {
                    denied += 1
                    evidence.witnesses.push({ type: 'fetch-denied', url: url.slice(0, 512), sessionId, at: new Date().toISOString() })
                    try { await browser.cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId) } catch {}
                    return
                }
                // Minimal blank HTML with NO inline script. The pinned module
                // is imported later by CDP dynamic import with absolute URL.
                const body = allowed.body ?? Buffer.from('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; connect-src \'none\'; img-src \'none\'; style-src \'none\'"><title>qa28-fixture</title>')
                fulfilled += 1
                evidence.witnesses.push({ type: 'fetch-fulfilled', url, sha256: SHA256(body), sessionId, at: new Date().toISOString() })
                try {
                    await browser.cdp.send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [
                            { name: 'content-type', value: allowed.contentType },
                            { name: 'cache-control', value: 'no-store' },
                            { name: 'content-security-policy', value: "default-src 'none'; script-src 'self'; connect-src 'none'; img-src 'none'; style-src 'none'" },
                        ],
                        body: body.toString('base64'),
                    }, sessionId)
                } catch (error) { evidence.failures.push({ step: 'fetch', message: String(error?.stack || error) }) }
            })
        }
        installFetchHandler()

        // Dynamic import of the pinned module into a target, after navigation.
        // The onWitness callback emits a structured console marker per witness.
        const bindClient = async (instance, tabName) => {
            const rec = instanceOf(instance)
            const tab = tabOf(rec, tabName)
            const expression = `(async () => {
                const m = await import(${JSON.stringify(rec.urls.scenarios)});
                globalThis.__qa28Token = null;
                const emit = d => console.info('QA28_WITNESS ' + JSON.stringify({ ...d, targetId: ${JSON.stringify(tab.targetId)}, requestToken: globalThis.__qa28Token }));
                globalThis.__qa28Client = m.createFixture(m.traceFactory(indexedDB, emit, ${JSON.stringify(`${instance}:${tabName}`)}), emit);
                return true;
            })()`
            await browser.callClient(tab, expression)
            // Prove via CDP that this target is at the expected origin and
            // that fixture storage keys live in that exact partition.
            const observed = await browser.callClient(tab, `(async () => ({
                href: location.href,
                origin: location.origin,
                dbName: (await indexedDB.databases()).map(d => d.name)
            }))()`).catch(error => die(`CDP storage-key verification failed: ${error.message}`))
            if (observed?.href !== rec.urls.root || observed?.origin !== rec.origin) die(`target origin mismatch: ${JSON.stringify(observed)} != ${rec.origin}`)
            if (!Array.isArray(observed.dbName)) die('CDP storage-key verification did not return database names')
            evidence.tabs[`${instance}:${tabName}`] = {
                targetId: tab.targetId, sessionId: tab.sessionId,
                origin: observed.origin, expectedInstanceOrigin: rec.origin,
                observedHref: observed.href, databaseNames: observed.dbName,
                scenarioUrl: rec.urls.scenarios, boundAt: new Date().toISOString(),
            }
        }
        const ensureClient = async (instance, tabName) => {
            const rec = instanceOf(instance)
            let tab = rec.clients.get(tabName)
            if (!tab) {
                tab = await browser.newTab(`${instance}:${tabName}`)
                rec.clients.set(tabName, tab)
                browser.tabs.set(`${instance}:${tabName}`, tab)
                await browser.navigate(tab, rec.urls.root)
            }
            return tab
        }
        const bound = new Set()
        // Starts the exact Runtime.evaluate and synchronously returns its
        // tracked handle: record, CDP id/token, session, and the raw promise.
        // Nothing downstream may infer identity from evidence.calls order.
        const startTrackedCall = (instance, tabName, step, input, label) => {
            assertNotShuttingDown('fixture dispatch')
            const rec = instanceOf(instance)
            const tab = rec.clients.get(tabName) ?? null
            if (!tab) return null
            const record = { kind: label, instance, tab: tabName, targetId: tab.targetId, sessionId: tab.sessionId, origin: new URL(tab.origin).origin, step, input, at: new Date().toISOString() }
            const requestId = browser.cdp.allocId()
            const requestToken = `${tab.targetId}:${requestId}`
            // The fixture call signature is untouched; the exact request token
            // is published on the page so the witness marker can carry it.
            const expression = `(async () => {
                const c = globalThis.__qa28Client;
                if (!c) throw new Error('fixture client missing');
                globalThis.__qa28Token = ${JSON.stringify(requestToken)};
                return await c(${JSON.stringify(step)}, ${JSON.stringify(input ?? {})});
            })()`
            const tracked = browser.evalTracked(expression, tab.sessionId, requestId)
            record.requestId = requestId
            record.requestSessionId = tab.sessionId
            record.requestToken = requestToken
            record.tracked = tracked.promise
            evidence.calls.push(record)
            return { record, requestId, sessionId: tab.sessionId, targetId: tab.targetId, requestToken, promise: tracked.promise }
        }
        // Unwraps the CDP result value and rejects a thrown page exception
        // while keeping the request handle intact.
        const settleTrackedCall = async (handle, label, step) => {
            if (!handle) die('tracked call handle missing (no bound client)')
            const { record } = handle
            record.raw = label === 'restart-hold'
                ? await handle.promise
                : await withTimeout(handle.promise, timeoutMs, `fixture step ${step}`)
            if (record.raw?.exceptionDetails) {
                const description = record.raw.exceptionDetails.exception?.description || record.raw.exceptionDetails.text
                throw new Error(`${step}: page exception: ${description}`)
            }
            const value = record.raw?.result?.value
            if (!value || typeof value !== 'object' || !('result' in value)) die(`${step}: fixture returned no valid envelope`)
            record.envelope = value
            return value
        }
        const invoke = async (instance, tabName, step, input = {}, label = 'call') => {
            assertNotShuttingDown(`fixture dispatch pre-${label}`)
            quotaDriver.assertCallAllowed(instance)
            await ensureClient(instance, tabName)
            // ensureClient can create a tab and await navigation; re-read the
            // gate before the effective command is sent.
            assertNotShuttingDown(`fixture dispatch ${step}`)
            quotaDriver.assertCallAllowed(instance)
            const key = `${instance}:${tabName}`
            if (!bound.has(key)) { await bindClient(instance, tabName); bound.add(key) }
            assertNotShuttingDown(`fixture dispatch ${step}`)
            quotaDriver.assertCallAllowed(instance)
            const handle = startTrackedCall(instance, tabName, step, input, label)
            if (!handle) die(`${step}: bound client missing after ensureClient`)
            try {
                const envelope = await settleTrackedCall(handle, label, step)
                writeEvidence()
                return envelope
            } catch (cause) {
                handle.record.error = String(cause?.stack || cause)
                // A restart-held call is expected to fail at browser kill; that
                // is the non-delivery witness, not a driver failure.
                if (label !== 'restart-hold') evidence.failures.push({ step, message: handle.record.error })
                writeEvidence()
                throw cause
            }
        }

        let matrixUntil
        const quotaDriver = createQuotaDriver({ cdp: { send: (...args) => browser.send(...args) },
            instanceOf, invoke, evidence, writeEvidence, matrixDeadline: () => Math.min(matrixUntil, hardUntil) })
        const driver = {
            native: true,
            async call(instance, tab, step, input = {}) { return invoke(instance, tab, step, input, 'call') },
            withQuota: quotaDriver.withQuota,
            quota: quotaDriver.quota,
            async reload(instance, tab) {
                const rec = instanceOf(instance)
                const existing = tabOf(rec, tab)
                await browser.navigate(existing, rec.urls.root)
                bound.delete(`${instance}:${tab}`)
                await bindClient(instance, tab)
                evidence.calls.push({ kind: 'reload', instance, tab, targetId: existing.targetId, origin: new URL(existing.origin).origin, at: new Date().toISOString() })
                writeEvidence()
            },
            async restart(instance, tab, step, input = {}) {
                // Bind strict native completion to the exact Runtime.evaluate
                // session, step/ID and per-request token; track that specific
                // CDP message until browser exit and pipe EOF. An early
                // response, a different request, or any other session is
                // never proof.
                const rec = instanceOf(instance)
                const tabRef = tabOf(rec, tab)
                const expectedSession = tabRef.sessionId
                const expectedTarget = tabRef.targetId
                const originBefore = new URL(rec.origin).origin
                const before = browser.nativeCompleteWitnesses.length
                let heldSettled = false
                // Explicit tracked handle; never inferred from evidence order.
                const handle = startTrackedCall(instance, tab, step, input, 'restart-hold')
                if (!handle) die('restart: no bound client for the held call')
                handle.promise.then(() => { heldSettled = true }, () => { heldSettled = true })
                handle.promise.catch(() => {})
                const requestToken = handle.requestToken
                if (!requestToken || handle.sessionId !== expectedSession || handle.targetId !== expectedTarget) {
                    die('restart: held request not bound to exact session/target/token')
                }
                let witness = null
                try {
                    const deadline = Date.now() + CDP_TIMEOUT_MS
                    while (!heldSettled && Date.now() < deadline) {
                        witness = browser.nativeCompleteWitnesses.slice(before).find(w =>
                            w.sessionId === expectedSession
                            && w.detail?.step === step
                            && w.detail?.id === (input.id ?? input.operationId)
                            && w.detail?.targetId === expectedTarget
                            && w.detail?.requestToken === requestToken)
                        if (witness) break
                        await new Promise(r => setTimeout(r, 25))
                    }
                    if (!witness) die('no native-complete witness bound to the exact held request before exit or deadline')
                } catch (error) {
                    evidence.failures.push({ step: 'restart-witness', message: String(error?.stack || error) })
                    writeEvidence()
                    throw error
                }
                if (heldSettled) die('restart: held client call settled before process kill')
                // Native completion durability must be observed in the witness.
                const completion = witness.detail?.completion
                if (completion?.nativeComplete !== true || completion.event !== 'complete' || completion.durability !== 'strict') {
                    die(`restart requires observed strict transaction completion: ${JSON.stringify(completion ?? null)}`)
                }
                // The held request must still be outstanding in the exact pipe.
                const heldRequest = browser.cdp.heldRequest(handle.requestId)
                if (!heldRequest || heldRequest.sessionId !== expectedSession
                    || heldRequest.method !== 'Runtime.evaluate' || heldRequest.respondedAt !== null) {
                    die('restart: held request is not an outstanding exact Runtime.evaluate')
                }
                evidence.witnesses.push({ type: 'restart-native-complete', witness, requestToken, requestId: handle.requestId, sessionId: expectedSession, targetId: expectedTarget, heldSettledBeforeKill: heldSettled, at: new Date().toISOString() })
                // The exact held record must survive the clean drain; if the
                // pipe loses it, killBrowser fails rather than claiming proof.
                browser.cdp?.retain?.(handle.requestId)
                const previousPid = browser.child.pid
                const previousChild = browser.child
                const previousCdp = browser.cdp
                await killBrowser(browser, evidence, true)
                // After confirmed exit + pipe EOF, the exact held request must
                // never have received a response.
                const afterExit = previousCdp.heldRequest(handle.requestId)
                const heldResponseObserved = Boolean(afterExit && afterExit.respondedAt)
                if (heldResponseObserved) die('restart: held request received an early response before exit')
                trackRegistryTask(handle.promise.catch(() => {}))
                // Fold the old Browser's drop count in exactly once. Zero the
                // field on the discarded instance so a later write cannot add
                // it again if the replacement launch rejects before assignment.
                droppedTraceEvents += browser?.traceDropped ?? 0
                if (browser) browser.traceDropped = 0
                browser = await launchBrowser(cfg, profile, pin, selfNetns, spawn, CDP_TIMEOUT_MS, nativeOpenTrace)
                installFetchHandler()
                evidence.launches.push({ pid: browser.child.pid, previousPid, ...browser.proof, launch: browser.launch })
                browser.tabs = new Map()
                bound.clear()
                for (const [name, inst] of instances) {
                    for (const [tabName, old] of inst.clients) {
                        const next = await browser.newTab(`${name}:${tabName}`)
                        inst.clients.set(tabName, next)
                        browser.tabs.set(`${name}:${tabName}`, next)
                        await browser.navigate(next, old.origin)
                    }
                }
                if (instanceOf(instance).origin !== originBefore) die('restart changed instance origin')
                await bindClient(instance, tab)
                bound.add(`${instance}:${tab}`)
                // Readback proves actual origin AND storage key retention.
                const snap = await invoke(instance, tab, 'snapshot', {}, 'restart-readback')
                const rows = Array.isArray(snap.snapshot?.rows) ? snap.snapshot.rows : []
                const manifestRow = rows.find(r => Array.isArray(r.id) && r.id[0] === 1 && r.id[1] === 'manifest' && r.id[2] === 'current')
                // Exact four-component due key [1,'due',id,'finish']; never a
                // wrong or missing row. A missing due blocks finish replay.
                const dueId = input.id ?? input.operationId
                const exactDue = rows.find(r => Array.isArray(r?.id) && r.id.length === 4
                    && r.id[0] === 1 && r.id[1] === 'due' && r.id[2] === dueId && r.id[3] === 'finish') ?? null
                evidence.witnesses.push({
                    type: 'restart-retained-storage', pid: browser.child.pid, previousPid,
                    origin: originBefore, observedOrigin: new URL(tabOf(rec, tab).origin).origin,
                    manifestRowPresent: Boolean(manifestRow), exactDueKey: exactDue?.id ?? null, dueState: exactDue?.state ?? null,
                    state: snap.snapshot?.state ?? null, rowCount: rows.length,
                    heldResponseObserved, heldSettled, completion, delivered: false, at: new Date().toISOString(),
                })
                if (!manifestRow) die('restart readback missing retained manifest/storage key')
                if (step === 'finish' && (!exactDue || exactDue.id[2] !== dueId)) die('restart readback missing exact due target row')
                writeEvidence()
                return { witness: witness.detail, delivered: false, snapshot: snap.snapshot, result: snap.result }
            },
        }

        // The shared independent acceptance driver is called exactly ONCE.
        matrixUntil = performance.now() + timeoutMs
        const report = await withTimeout(trackRegistryTask(runAcceptance(driver, { vectors, onCase: outcome => {
            evidence.calls.push({ kind: 'acceptance-case', name: outcome.name, status: outcome.status, assertions: outcome.assertions.length, durationMs: outcome.durationMs })
            evidence.resourceSamples.push(resourceSample())
            writeEvidence()
        } })), timeoutMs, 'runAcceptance')
        evidence.acceptance = report
        evidence.fetch = { fulfilled, denied, allowedUrls: [...exactUrls.keys()] }
        if (denied > 0) die(`${denied} unrecognized request(s); fixture must only request exact allowlisted URLs`)
        if (report.summary.fail > 0) die(`runAcceptance failed ${report.summary.fail} case(s)`)
        // Native tier accepts no SKIP: every native case must run and pass.
        if (report.summary.skip > 0) die(`native acceptance produced ${report.summary.skip} SKIP case(s)`)
        if (evidence.failures.length > 0) die(`${evidence.failures.length} recorded driver/fetch failure(s) prevent PASS`)
        evidence.status = 'PASS'
    } catch (cause) {
        evidence.status = 'FAIL'
        evidence.failures.push({ step: 'runner', message: String(cause?.stack || cause) })
        process.exitCode = cause?.exitCode || 1
    } finally {
        clearTimeout(hardTimer)
        let shutdownProven = false
        try {
            await shutdownAll(evidence)
            shutdownProven = true
        } catch (cause) {
            evidence.status = 'FAIL'
            evidence.failures.push({ step: 'cleanup', message: String(cause?.stack || cause) })
            process.exitCode = 1
        }
        evidence.terminal = browser?.terminal ? browser.terminal() : evidence.terminal
        evidence.resourceSamples.push(resourceSample())
        evidence.finishedAt = new Date().toISOString()
        evidence.durationMs = Date.now() - startedMs
        // Retain the private profile when shutdown is unproven; never delete
        // while a child may still hold it.
        if (shutdownProven) {
            try { rmSync(profile, { recursive: true, force: true }); evidence.profileRemoved = true } catch (cause) {
                evidence.status = 'FAIL'
                evidence.failures.push({ step: 'profile-cleanup', message: String(cause) })
                process.exitCode = 1
            }
        } else {
            evidence.profileRetained = profile
        }
        // Any recorded failure prevents PASS, even one appended during drain.
        finalizeStatus(evidence)
        writeEvidence()
    }
}

export { CdpPipe, withTimeout, oracleVectorsMatch, assertNotShuttingDown, shutdownAll, killBrowser, teardownFor, launchBrowser, registerBrowser, trackRegistryTask, browserRegistry, registryTasks, isShuttingDown, setSignalGroup, finalizeStatus, waitStreamEnd, Browser, createInitialBrowser, sandboxDisableArg, writeReceipt }

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
    main().catch(cause => {
        process.stderr.write(`[qa28-fixture] FAIL: ${String(cause?.stack || cause)}\n`)
        process.exitCode = cause?.exitCode || 1
    })
}
