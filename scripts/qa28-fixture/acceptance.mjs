#!/usr/bin/env node
// QA28 independent acceptance oracle (authoritative V5 seam).
//
// Owned file. No wallet/product imports. All expectations are the frozen
// FixtureReview literals, never recomputed from observed fixture state.
//
// Public seam (verbatim from Main):
//   await driver.call(instance, tab, step, input = {}) -> { result, snapshot? }
//   snapshot = { rows, state: [balanceCents, sequence, revision, cursor] }
//   driver.restart(instance, tab, step, input) -> witness {type:'native-complete',...}, delivered:false
//   driver.reload(instance, tab) -> awaits new client
//   driver.quota(instance, tab, step, input) -> same envelope as call
//
// Result vocabulary: ready/observed/committed/rejected/not-admitted/aborted/unknown;
// milestones accepted-start/settled-result; value {stake,gross,profit?}.

import { readFile } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'
import { pathToFileURL } from 'node:url'

const LITERAL_PATH = process.env.QA28_ORACLE_JSON ?? null

export const VECTORS = Object.freeze({
    primary: Object.freeze({
        initial: Object.freeze([101, 0, 0, 0]),
        accept25: Object.freeze([76, 1, 1, 1]),
        finish25: Object.freeze([126, 2, 2, 1]),
        effects: Object.freeze([Object.freeze(['op-A', 'debit', -25]), Object.freeze(['op-A', 'return', 50])]),
        terminal: Object.freeze([25, 50, 25]),
    }),
    contention: Object.freeze({
        initial: Object.freeze([100, 0, 0, 0]),
        afterDistinct60BeforeFinish: Object.freeze([40, 2, 1, 1]),
        afterWinnerFinish: Object.freeze([90, 3, 2, 1]),
        effects: Object.freeze([Object.freeze(['actual winner', 'debit', -60]), Object.freeze(['actual winner', 'return', 50])]),
        terminal: Object.freeze([60, 50, -10]),
        loserReplay: Object.freeze({ sequence: 2, revision: 1 }),
    }),
    exactAndZero: Object.freeze({
        initial: Object.freeze([101, 0, 0, 0]),
        accept101: Object.freeze([0, 1, 1, 1]),
        finish101: Object.freeze([50, 2, 2, 1]),
        acceptNext1: Object.freeze([49, 3, 3, 2]),
        finishNext1: Object.freeze([49, 4, 4, 2]),
        terminalAfterNext1: Object.freeze([1, 0, -1]),
        next1ReturnRow: 'absent',
    }),
})

export async function loadVectors(path = LITERAL_PATH) {
    if (!path) return VECTORS
    const parsed = JSON.parse(await readFile(resolvePath(path), 'utf8'))
    // Private-oracle prose for the rejection replay is not a structured
    // vector; the matrix asserts its sequence/revision independently. It is
    // exempt entirely. exactAndZero.initial is the one documented redundant
    // omission; every other group.field must exist and equal its literal.
    const OMITTABLE = new Set(['contention.loserReplay', 'exactAndZero.initial'])
    for (const [group, fields] of Object.entries(VECTORS)) {
        for (const [field, expected] of Object.entries(fields)) {
            const key = `${group}.${field}`
            if (key === 'contention.loserReplay') continue
            const source = parsed?.[group]
            if (!(source && typeof source === 'object' && !Array.isArray(source) && Object.hasOwn(source, field))) {
                if (OMITTABLE.has(key)) continue
                throw new Error(`QA28 frozen oracle missing: ${key}`)
            }
            if (!deepEqual(source[field], expected)) {
                throw new Error(`QA28 frozen oracle drift: ${key}`)
            }
        }
    }
    return VECTORS
}

// --- ledger ---------------------------------------------------------------

function ledger(name) {
    const assertions = [], receipts = []
    return {
        name, assertions, receipts,
        check(label, pass, expected, actual, witness) {
            const a = { name: label, pass: Boolean(pass), expected, actual }
            if (witness !== undefined) a.witness = witness
            assertions.push(a)
        },
        eq(label, expected, actual, witness) { this.check(label, deepEqual(actual, expected), expected, actual, witness) },
        receipt(label, value) { receipts.push({ name: label, value: copy(value) }) },
    }
}
function deepEqual(a, b) {
    if (Object.is(a, b)) return true
    if (typeof a !== typeof b || a === null || b === null) return false
    if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]))
    if (typeof a === 'object') {
        const ka = Object.keys(a).sort(), kb = Object.keys(b).sort()
        return ka.length === kb.length && ka.every((k, i) => k === kb[i] && deepEqual(a[k], b[k]))
    }
    return false
}
function copy(v) { try { return JSON.parse(JSON.stringify(v)) } catch { return v === undefined ? null : String(v) } }

// --- seam helpers ---------------------------------------------------------

async function call(d, instance, tab, step, input = {}, L, label = step) {
    let raw, thrown = null
    try { raw = await d.call(instance, tab, step, input) } catch (e) { thrown = e; raw = null }
    L.receipt(label, { input: copy(input), raw: copy(raw), thrown: thrown ? String(thrown) : null })
    L.check(`${label}: seam returns envelope`, Boolean(raw) && !thrown, 'envelope/no throw', thrown ? String(thrown) : (raw ? 'envelope' : null))
    return raw
}
async function quota(d, instance, tab, step, input, L, label) {
    if (typeof d.quota !== 'function') throw new Error('quota seam required')
    const raw = await d.quota(instance, tab, step, input)
    L.receipt(label, { input: copy(input), raw: copy(raw) })
    return raw
}
async function restart(d, instance, tab, step, input, L, label) {
    if (typeof d.restart !== 'function') throw new Error('restart seam required')
    const raw = await d.restart(instance, tab, step, input)
    L.receipt(label, copy(raw))
    return raw
}
async function reload(d, instance, tab, L, label) {
    if (typeof d.reload !== 'function') throw new Error('reload seam required')
    const raw = await d.reload(instance, tab)
    L.receipt(label, copy(raw) ?? 'reloaded')
}

const state = e => e?.snapshot?.state ?? e?.result?.state ?? e?.data?.snapshot?.state ?? null
const rows = e => e?.snapshot?.rows ?? e?.data?.snapshot?.rows ?? []
const result = e => e?.result ?? e?.data?.result ?? null
const rowFor = (e, kind, id, suffix) => rows(e).find(r => Array.isArray(r?.id) && r.id[0] === 1 && r.id[1] === kind && r.id[2] === id && (suffix === undefined ? (r.id.length === 3) : (r.id.length === 4 && r.id[3] === suffix)))
const effectRows = e => rows(e).filter(r => Array.isArray(r?.id) && r.id[1] === 'wallet-effect')
const keyRows = e => rows(e).filter(r => Array.isArray(r?.id) && ['manifest','wallet','cursor','admission'].includes(r.id[1]) && r.id[2] === 'current')
const exactDueRow = (envelope, id) => rows(envelope).find(r => Array.isArray(r?.id)
    && r.id.length === 4 && r.id[0] === 1 && r.id[1] === 'due' && r.id[2] === id && r.id[3] === 'finish') ?? null
const dueKeySet = (envelope, id) => rows(envelope).filter(r => Array.isArray(r?.id) && r.id[1] === 'due' && r.id[2] === id)
    .map(r => JSON.stringify(r.id)).sort()
function economicPayload(envelope) {
    const value = copy(envelope?.result)
    if (!value || typeof value !== 'object') return value
    delete value.replay
    delete value.delivery
    return value
}
export const QUOTA_KEY_SEAM = Object.freeze({ exactDueRow, dueKeySet })
export const RESTART_CONTRACT = Object.freeze({
    dueTarget: (envelope, id) => exactDueRow(envelope, id)?.id?.[2] ?? null,
    terminal: (envelope, id) => rowFor(envelope, 'final', id, 'settled')?.result ?? null,
    sameEconomic: (a, b) => deepEqual(economicPayload({ result: a }), economicPayload({ result: b })),
})

// --- finite case matrix ---------------------------------------------------

const CASES = []

function add(name, fn, opts = {}) { CASES.push({ name, fn, ...opts }) }

add('bootstrap-post-put-abort', async (d, L, v) => {
    const bad = 'instance-bootstrap-abort', fresh = 'instance-bootstrap-fresh', t = 'tab-1'
    const setup = await call(d, bad, t, 'setup', { balance: 101, fault: 'abort-after-put' }, L, 'setup-abort-after-put')
    L.eq('abort result kind', 'aborted', result(setup)?.kind)
    // The post-abort image must be OBSERVED. `rows: []` is the real empty
    // database; an unreadable one reports `rows: null` and must not pass here.
    // Check the array requirement directly: `rows()` maps null to [], so a
    // malformed `{status:'absent', rows:null}` envelope would slip past it.
    L.check('abort image observed', setup?.snapshot?.status === 'absent' && Array.isArray(setup?.snapshot?.rows), true,
        { status: setup?.snapshot?.status ?? null, isArray: Array.isArray(setup?.snapshot?.rows) })
    L.eq('abort leaves no raw rows', 0, rows(setup).length)
    // Zero rows alone would also pass on a put that never committed. The
    // native abort witness is what proves the versionchange transaction
    // actually ran and rolled back.
    L.eq('abort witnessed natively', true, result(setup)?.completionObserved)
    L.eq('abort completion event', 'abort', result(setup)?.completion?.event)
    // Recovery must be proven on the SAME instance that aborted: a fresh
    // instance would pass even if the aborted one were left unusable.
    const ok = await call(d, bad, t, 'setup', { balance: 101 }, L, 'setup-reopen-after-abort')
    L.eq('same-instance reopen readies initial image', v.primary.initial, state(ok))
    L.eq('same-instance ready result', 'ready', result(ok)?.kind)
    const start = await call(d, bad, t, 'start', { id: 'op-A', stake: 25 }, L, 'start-after-abort')
    L.eq('accept25 state', v.primary.accept25, state(start))
    L.eq('committed start milestone', 'accepted-start', result(start)?.milestone)
})

add('ledger-exact-signed-gross', async (d, L, v) => {
    const a = 'instance-ledger', t = 'tab-1'
    await call(d, a, t, 'setup', { balance: 101 }, L, 'setup-ledger')
    const start = await call(d, a, t, 'start', { id: 'op-A', stake: 25 }, L, 'start-25')
    L.eq('immutable accepted stake and selected gross', [25, 50], [result(start)?.value?.stake, result(start)?.value?.gross])
    L.eq('only debit present before finish', [['op-A', 'debit', -25]], effectRows(start).map(r => [r.id[2], r.id[3], r.cents]))
    L.eq('exact finish due present', [1, 'due', 'op-A', 'finish'], rowFor(start, 'due', 'op-A', 'finish')?.id)
    L.eq('finish capacity reserved', [1, 'reserve', 'op-A'], rowFor(start, 'reserve', 'op-A')?.id)
    L.eq('state after accept25', v.primary.accept25, state(start))
    const finish = await call(d, a, t, 'finish', { id: 'op-A' }, L, 'finish-25')
    L.eq('state after finish25', v.primary.finish25, state(finish))
    const fr = result(finish)
    L.eq('finish gross', 50, fr?.value?.gross)
    L.eq('finish profit', v.primary.terminal[2], fr?.value?.profit)
    for (const [id, kind, cents] of v.primary.effects) {
        const row = effectRows(finish).find(r => r.id[2] === id && r.id[3] === kind)
        L.eq(`effect ${id}/${kind} signed cents`, cents, row?.cents)
    }
    L.eq('finish closes the retained due', 'done', rowFor(finish, 'due', 'op-A', 'finish')?.state)
    L.eq('finish releases the retained reservation', 'released', rowFor(finish, 'reserve', 'op-A')?.state)
    L.eq('start replay returns original accepted result', result(start)?.value,
        result(await call(d, a, t, 'start', { id: 'op-A', stake: 25 }, L, 'replay-start-after-final'))?.value)
    const replay = await call(d, a, t, 'finish', { id: 'op-A' }, L, 'replay-finish')
    L.eq('replay finish immutable', true, result(replay)?.replay)
    L.eq('replay finish state', v.primary.finish25, state(replay))
})

add('accept-and-finish-abort-after-put', async (d, L, v) => {
    const a = 'instance-write-abort', t = 'tab-1', id = 'op-A'
    const initial = await call(d, a, t, 'setup', { balance: 101 }, L, 'setup-write-abort')
    const failedStart = await call(d, a, t, 'start', { id, stake: 25, fault: 'abort-after-put' }, L, 'abort-start')
    L.eq('start abort', ['aborted', 'explicit-abort'], [result(failedStart)?.kind, result(failedStart)?.code])
    L.eq('start abort leaves funded rows intact', rows(initial), rows(failedStart))
    await reload(d, a, t, L, 'reopen-after-start-abort')
    const accepted = await call(d, a, t, 'start', { id, stake: 25 }, L, 'retry-exact-start')
    L.eq('exact retry accepted', v.primary.accept25, state(accepted))
    const failedFinish = await call(d, a, t, 'finish', { id, fault: 'abort-after-put' }, L, 'abort-finish')
    L.eq('finish abort', ['aborted', 'explicit-abort'], [result(failedFinish)?.kind, result(failedFinish)?.code])
    L.eq('finish abort retains the entire accepted image', rows(accepted), rows(failedFinish))
    await reload(d, a, t, L, 'reopen-after-finish-abort')
    const finished = await call(d, a, t, 'finish', { id }, L, 'retry-exact-finish')
    L.eq('exact due settles once after abort', v.primary.finish25, state(finished))
})

add('exact-zero-cursor-advance', async (d, L, v) => {
    const a = 'instance-exact', t = 'tab-1'
    await call(d, a, t, 'setup', { balance: 101 }, L, 'setup-exact')
    L.eq('initial', v.exactAndZero.initial, state(await call(d, a, t, 'snapshot', {}, L, 'snapshot-exact')))
    const s1 = await call(d, a, t, 'start', { id: 'op-A', stake: 101 }, L, 'accept-101')
    L.eq('accept101', v.exactAndZero.accept101, state(s1))
    const f1 = await call(d, a, t, 'finish', { id: 'op-A' }, L, 'finish-101')
    L.eq('finish101', v.exactAndZero.finish101, state(f1))
    const s2 = await call(d, a, t, 'start', { id: 'op-B', stake: 1 }, L, 'accept-next1')
    L.eq('acceptNext1', v.exactAndZero.acceptNext1, state(s2))
    const f2 = await call(d, a, t, 'finish', { id: 'op-B' }, L, 'finish-next1')
    L.eq('finishNext1', v.exactAndZero.finishNext1, state(f2))
    L.eq('terminalAfterNext1', v.exactAndZero.terminalAfterNext1, [result(f2)?.value?.stake, result(f2)?.value?.gross, result(f2)?.value?.profit])
    L.eq('next1 return row absent', null, rowFor(f2, 'wallet-effect', 'op-B', 'return') ?? null)
})

add('same-id-and-distinct-tab-races', async (d, L, v) => {
    const same = 'instance-same-id', distinctInst = 'instance-distinct-id', t1 = 'tab-1', t2 = 'tab-2'

    // Same-ID race: one accept, one replay; one finish, one replay.
    await call(d, same, t1, 'setup', { balance: 100 }, L, 'setup-same-id')
    const [sr1, sr2] = await Promise.all([
        call(d, same, t1, 'start', { id: 'op-race', stake: 60 }, L, 'same-start-t1'),
        call(d, same, t2, 'start', { id: 'op-race', stake: 60 }, L, 'same-start-t2'),
    ])
    L.eq('same-id after start [40,1,1,1]', [40,1,1,1], state(sr2) ?? state(sr1))
    const startResults = [result(sr1), result(sr2)]
    L.eq('same-id start one original', 1, startResults.filter(r => r?.kind === 'committed' && r?.replay !== true).length)
    L.eq('same-id start one replay', 1, startResults.filter(r => r?.replay === true).length)
    const [sf1, sf2] = await Promise.all([
        call(d, same, t1, 'finish', { id: 'op-race' }, L, 'same-finish-t1'),
        call(d, same, t2, 'finish', { id: 'op-race' }, L, 'same-finish-t2'),
    ])
    L.eq('same-id after finish [90,2,2,1]', [90,2,2,1], state(sf2) ?? state(sf1))
    const finishResults = [result(sf1), result(sf2)]
    L.eq('same-id finish one original', 1, finishResults.filter(r => r?.kind === 'committed' && r?.replay !== true).length)
    L.eq('same-id finish one replay', 1, finishResults.filter(r => r?.replay === true).length)

    // Distinct 60/60 race: rejection consumes one sequence, retained at 2/1.
    await call(d, distinctInst, t1, 'setup', { balance: 100 }, L, 'setup-distinct-id')
    const [dr1, dr2] = await Promise.all([
        call(d, distinctInst, t1, 'start', { id: 'op-d1', stake: 60 }, L, 'distinct-start-d1'),
        call(d, distinctInst, t2, 'start', { id: 'op-d2', stake: 60 }, L, 'distinct-start-d2'),
    ])
    const raced = await call(d, distinctInst, t1, 'snapshot', {}, L, 'distinct-starts-complete')
    L.eq('distinct before finish', v.contention.afterDistinct60BeforeFinish, state(raced))
    const accepted = [dr1, dr2].find(r => result(r)?.kind === 'committed')
    L.eq('distinct race has one accepted ID', 1, [dr1, dr2].filter(r => result(r)?.kind === 'committed').length)
    const winnerId = accepted === dr1 ? 'op-d1' : 'op-d2'
    const loserId = accepted === dr1 ? 'op-d2' : 'op-d1'
    const rejected = [result(dr1), result(dr2)].find(r => r?.kind === 'rejected')
    L.eq('distinct loser sequence 2', 2, rejected?.sequence)
    L.eq('distinct loser revision 1', 1, rejected?.revision)
    const finished = await call(d, distinctInst, t1, 'finish', { id: winnerId }, L, 'distinct-winner-finish')
    L.eq('distinct after winner finish', v.contention.afterWinnerFinish, state(finished))
    L.eq('only winner debit and return', [[winnerId, 'debit', -60], [winnerId, 'return', 50]],
        effectRows(finished).map(r => [r.id[2], r.id[3], r.cents]).sort((a, b) => a[1].localeCompare(b[1])))
    const retry = await call(d, distinctInst, t2, 'start', { id: loserId, stake: 60 }, L, 'distinct-rejected-retry')
    L.eq('rejected retry changes no record', rows(finished), rows(retry))
    L.eq('rejection retained at [90,3,2,1]', v.contention.afterWinnerFinish, state(retry))
    L.eq('retry returns original rejection', 'rejected', result(retry)?.kind)
    L.eq('retry result sequence remains 2', 2, result(retry)?.sequence)
    L.eq('retry result revision remains 1', 1, result(retry)?.revision)
})

add('rejection-replay-reserve-capacity', async (d, L, v) => {
    const a = 'instance-refusal', t = 'tab-1'
    await call(d, a, t, 'setup', { balance: 100 }, L, 'setup-refusal')
    const before = rows(await call(d, a, t, 'snapshot', {}, L, 'snapshot-refusal'))
    const r = await call(d, a, t, 'start', { id: 'op-refuse', stake: 1000 }, L, 'reject-1000')
    L.eq('rejected kind', 'rejected', result(r)?.kind)
    L.eq('rejection is refusal', 'insufficient-funds', result(r)?.code)
    L.eq('rejection state [100,1,0,0]', [100,1,0,0], state(r))
    L.eq('rejection preserves wallet, cursor and admission', before.filter(r => ['wallet', 'cursor', 'admission'].includes(r.id[1])),
        rows(r).filter(r => ['wallet', 'cursor', 'admission'].includes(r.id[1])))
    L.eq('rejection creates no economic effect', [], effectRows(r))
    const replay = await call(d, a, t, 'start', { id: 'op-refuse', stake: 1000 }, L, 'replay-refusal')
    L.eq('refusal replay exact', result(r)?.sequence, result(replay)?.sequence)
    L.eq('refusal replay raw unchanged', rows(r), rows(replay))

    // Capacity saturation: two accepted bundles, both reserved live before finish.
    const cap = 'instance-capacity'
    await call(d, cap, t, 'setup', { balance: 100 }, L, 'setup-capacity')
    const b1 = await call(d, cap, t, 'start', { id: 'cap-1', stake: 25 }, L, 'capacity-first')
    const b2 = await call(d, cap, t, 'start', { id: 'cap-2', stake: 25 }, L, 'capacity-second')
    L.check('two bundles accepted', result(b1)?.kind === 'committed' && result(b2)?.kind === 'committed',
        'committed/committed', [result(b1)?.kind, result(b2)?.kind])
    L.check('first bundle reserve live', Boolean(rowFor(b2, 'reserve', 'cap-1')), true, Boolean(rowFor(b2, 'reserve', 'cap-1')))
    L.check('second bundle reserve live', Boolean(rowFor(b2, 'reserve', 'cap-2')), true, Boolean(rowFor(b2, 'reserve', 'cap-2')))
    const saturatedRows = rows(b2)
    const refusedCap = await call(d, cap, t, 'start', { id: 'cap-3', stake: 25 }, L, 'capacity-reject')
    L.eq('capacity saturates', ['not-admitted', 'capacity'], [result(refusedCap)?.kind, result(refusedCap)?.code])
    L.eq('capacity refusal raw unchanged', saturatedRows, rows(refusedCap))
    await call(d, cap, t, 'finish', { id: 'cap-2' }, L, 'capacity-finish-zero')
    L.eq('reservations allow both finishes at saturation', [100, 4, 4, 2],
        state(await call(d, cap, t, 'finish', { id: 'cap-1' }, L, 'capacity-finish-return')))
})

add('conflict-malformed-stale-ack', async (d, L, v) => {
    const a = 'instance-conflict', t = 'tab-1'
    await call(d, a, t, 'setup', { balance: 101 }, L, 'setup-conflict')
    const first = await call(d, a, t, 'start', { id: 'op-A', stake: 25 }, L, 'conflict-first')
    const raw = rows(first)
    const conflict = await call(d, a, t, 'start', { id: 'op-A', stake: 26 }, L, 'changed-stake')
    L.eq('changed stake conflicts', 'not-admitted', result(conflict)?.kind)
    L.eq('conflict raw rows unchanged', raw, rows(conflict))
    const bad = await call(d, a, t, 'start', { id: '', stake: 25 }, L, 'malformed-id')
    L.eq('malformed id refused', 'not-admitted', result(bad)?.kind)
    for (const [label, input] of [
        ['string-stake', { id: 'bad', stake: '25' }],
        ['fractional-cent', { id: 'bad', stake: 25.5 }],
        ['caller-gross', { id: 'bad', stake: 25, gross: 50 }],
    ]) {
        const invalid = await call(d, a, t, 'start', input, L, label)
        L.eq(`${label} refused`, ['not-admitted', 'invalid-input'], [result(invalid)?.kind, result(invalid)?.code])
        L.eq(`${label} retained original rows`, raw, rows(invalid))
    }
    const stale = await call(d, a, t, 'finish', { id: 'op-A', generation: -1 }, L, 'stale-generation')
    L.eq('stale generation refused', 'not-admitted', result(stale)?.kind)
    await call(d, a, t, 'finish', { id: 'op-A' }, L, 'finish-for-ack')
    const ack = await call(d, a, t, 'ack', { id: 'op-A' }, L, 'ack')
    L.check('ack final acknowledged', result(ack)?.delivery === 'acknowledged' || rowFor(ack, 'final', 'op-A', 'settled')?.delivery === 'acknowledged',
        'acknowledged', result(ack)?.delivery)
    const ackReplay = await call(d, a, t, 'finish', { id: 'op-A' }, L, 'finish-after-ack')
    L.eq('ack replay immutable', true, result(ackReplay)?.replay)
    L.eq('acknowledged replay never appears pending', 'acknowledged', result(ackReplay)?.delivery)
    L.eq('acknowledged replay changes no persisted rows', rows(ack), rows(ackReplay))
})

add('missing-corrupt-recovery', async (d, L, v) => {
    const a = 'instance-recovery', t = 'tab-1'
    await call(d, a, t, 'setup', { balance: 101 }, L, 'setup-recovery')
    const accepted = await call(d, a, t, 'start', { id: 'op-live', stake: 25 }, L, 'start-live')
    L.eq('live due present for damage', 'live', rowFor(accepted, 'due', 'op-live', 'finish')?.state)
    const corrupted = await call(d, a, t, 'damage', { kind: 'due', id: 'op-live' }, L, 'damage-live-due')
    const corruptRows = rows(corrupted)
    const refused = await call(d, a, t, 'finish', { id: 'op-live' }, L, 'finish-corrupt-due')
    L.check('finish refuses damaged due', result(refused)?.kind !== 'committed', 'not committed', result(refused)?.kind)
    L.eq('corrupt raw rows unchanged by refusal', corruptRows, rows(refused))

    // Separate clean instance: recovery-only finishes an existing live due.
    const recInst = 'instance-recovery-only'
    await call(d, recInst, t, 'setup', { balance: 101 }, L, 'setup-recovery-only')
    await call(d, recInst, t, 'start', { id: 'op-rec', stake: 25 }, L, 'start-recovery-only')
    await call(d, recInst, t, 'close', {}, L, 'close-admission')
    const fresh = await call(d, recInst, t, 'start', { id: 'op-new', stake: 25 }, L, 'fresh-after-close')
    L.eq('recovery gate closed', 'not-admitted', result(fresh)?.kind)
    const rec = await call(d, recInst, t, 'recover', { id: 'op-rec' }, L, 'recover-existing-due')
    L.eq('recovery-only finishes existing due', ['committed', 'settled-result'], [result(rec)?.kind, result(rec)?.milestone])
    L.eq('recovery-only final state', v.primary.finish25, state(rec))
    await reload(d, recInst, t, L, 'reload-recovery-only')
    const replay = await call(d, recInst, t, 'recover', { id: 'op-rec' }, L, 'recover-final')
    L.eq('closed final exact replay', ['committed', 'settled-result', true],
        [result(replay)?.kind, result(replay)?.milestone, result(replay)?.replay])
    L.eq('closed final replay leaves the full image unchanged', rows(rec), rows(replay))
})

add('origin-isolation-9999', async (d, L, v) => {
    const a = 'origin-a', sentinel = 'sentinel-9999', t = 'tab-1'
    await call(d, a, t, 'setup', { balance: 101 }, L, 'setup-origin-a')
    await call(d, sentinel, t, 'setup', { balance: 9999 }, L, 'setup-sentinel')
    L.eq('sentinel initial 9999', [9999, 0, 0, 0], state(await call(d, sentinel, t, 'snapshot', {}, L, 'snapshot-sentinel')))
    await call(d, sentinel, t, 'start', { id: 'op-S', stake: 25 }, L, 'sentinel-start')
    L.eq('sentinel mutated', [9974, 1, 1, 1], state(await call(d, sentinel, t, 'snapshot', {}, L, 'snapshot-sentinel-after')))
    L.eq('origin-a untouched', [101, 0, 0, 0], state(await call(d, a, t, 'snapshot', {}, L, 'snapshot-origin-a')))
})

add('native-restart-two-cuts', async (d, L, v) => {
    if (d.native !== true) {
        L.check('native restart SKIP (fake tier)', true, 'SKIP', 'SKIP')
        L.receipt('native-restart-SKIP', { reason: 'driver.native !== true' })
        return
    }
    const a = 'native-restart', t = 'tab-1', id = 'op-hold'
    await call(d, a, t, 'setup', { balance: 101 }, L, 'setup-native-restart')

    // Cut 1: held start after native complete. Reopen proves the debit committed.
    const heldStart = await restart(d, a, t, 'start', { id, stake: 25, fault: 'hold-after-complete' }, L, 'restart-held-start')
    L.eq('start native-complete witness', 'native-complete', heldStart?.witness?.type)
    L.eq('start witness id', id, heldStart?.witness?.id)
    L.eq('start witness step', 'start', heldStart?.witness?.step)
    L.eq('start completed with strict durability', ['complete', 'strict'], [heldStart?.witness?.completion?.event, heldStart?.witness?.completion?.durability])
    L.eq('start held call undelivered', false, heldStart?.delivered)
    await reload(d, a, t, L, 'reload-after-start-hold')
    const afterStart = await call(d, a, t, 'snapshot', {}, L, 'snapshot-after-start-hold')
    L.eq('reopen after held start [76,1,1,1]', v.primary.accept25, state(afterStart))
    const startDue = exactDueRow(afterStart, id)
    L.eq('first cut reopened exact due key', [1, 'due', id, 'finish'], startDue?.id ?? null)
    if (startDue?.state !== 'live') throw new Error('reopened live due required before finish')
    const finishTargetId = RESTART_CONTRACT.dueTarget(afterStart, id)

    // Cut 2: held finish after native complete. Reopen proves the gross committed.
    const heldFinish = await restart(d, a, t, 'finish', { id: finishTargetId, fault: 'hold-after-complete' }, L, 'restart-held-finish')
    L.eq('finish native-complete witness', 'native-complete', heldFinish?.witness?.type)
    L.eq('finish witness id', finishTargetId, heldFinish?.witness?.id)
    L.eq('finish witness step', 'finish', heldFinish?.witness?.step)
    L.eq('finish completed with strict durability', ['complete', 'strict'], [heldFinish?.witness?.completion?.event, heldFinish?.witness?.completion?.durability])
    L.eq('finish held call undelivered', false, heldFinish?.delivered)
    await reload(d, a, t, L, 'reload-after-finish-hold')
    const retained = await call(d, a, t, 'snapshot', {}, L, 'snapshot-after-finish-hold')
    L.eq('reopen after held finish [126,2,2,1]', v.primary.finish25, state(retained))
    const reopenedDue = exactDueRow(retained, finishTargetId)
    L.eq('reopened typed due carries replay target', [1, 'due', finishTargetId, 'finish'], reopenedDue?.id ?? null)
    L.eq('reopened typed due closed', 'done', reopenedDue?.state)
    const retainedFinal = RESTART_CONTRACT.terminal(retained, finishTargetId)
    if (reopenedDue?.state !== 'done' || !retainedFinal) throw new Error('reopened done due and terminal required before replay')
    const replayed = await call(d, a, t, 'finish', { id: RESTART_CONTRACT.dueTarget(retained, finishTargetId) }, L, 'replay-held-finish')
    L.eq('held finish returns exact replay', true, result(replayed)?.replay)
    L.eq('reopened terminal payload matches replay (transport excluded)', true, RESTART_CONTRACT.sameEconomic(retainedFinal, result(replayed)))
    L.eq('held finish replay leaves the full image unchanged', rows(retained), rows(replayed))
}, { nativeOnly: true })

// One quota lifecycle for the WHOLE case. Chromium 152 caches an origin's
// bucket space for 30s, so an override applied after the origin has already
// navigated or opened need not reach the next write, and no sleep defeats it.
// The driver applies the quota to a never-used instance/origin BEFORE any
// navigation, bind or IDB open, keeps it active across setup, both fault cuts
// and the intervening normal accept, and restores it in `finally`.
add('native-quota-both-legs', async (d, L, v) => {
    if (d.native !== true) {
        L.check('native quota SKIP (fake tier)', true, 'SKIP', 'SKIP')
        L.receipt('native-quota-SKIP', { reason: 'driver.native !== true' })
        return
    }
    if (typeof d.withQuota !== 'function') throw new Error('withQuota lifecycle seam required')
    const a = 'native-quota', t = 'tab-1', id = 'op-qa'
    // The filler key must never persist. Asserting it independently of the
    // row-image comparison means a projection that hid the row could not
    // excuse a real mutation.
    const fillerRows = envelope => rows(envelope).filter(r => Array.isArray(r?.id) && r.id[1] === 'quota-filler')
    const fillerAbsent = (label, envelope) => L.eq(label, [], fillerRows(envelope).map(r => r.id))
    await d.withQuota(a, async lifecycle => {
        L.eq('quota lifecycle instance', a, lifecycle?.instance)
        L.eq('quota lifecycle size', 32 * 1024 * 1024, lifecycle?.quotaSize)
        // Setup and the first read happen INSIDE the open override window.
        await call(d, a, t, 'setup', { balance: 101 }, L, 'setup-native-quota')
        const initialRows = rows(await call(d, a, t, 'snapshot', {}, L, 'snapshot-before-quota'))
        fillerAbsent('no persisted quota-filler key before first cut', { snapshot: { rows: initialRows } })

        // Leg 1: quota abort on accept leaves the raw image byte-identical.
        const qa = await quota(d, a, t, 'start', { id, stake: 25, fault: 'quota' }, L, 'quota-start')
        L.eq('quota start aborted', 'aborted', result(qa)?.kind)
        L.eq('native quota DOM error provenance', 'QuotaExceededError', qa?.error?.name ?? result(qa)?.error?.name ?? qa?.error?.nativeError?.name)
        L.eq('native quota start tx abort observed', 'abort', qa?.completion?.event ?? result(qa)?.completion?.event)
        L.check('quota start leaves no exact due', !QUOTA_KEY_SEAM.exactDueRow(qa, id), true, QUOTA_KEY_SEAM.dueKeySet(qa, id))
        L.eq('quota start raw rows unchanged', initialRows, rows(qa))
        fillerAbsent('quota start persists no filler key', qa)

        // Intervening normal accept, still under the same active override: the
        // accepted image must be the ordinary one, so the second cut below is
        // measured against real state rather than a refused transaction.
        const accepted = await call(d, a, t, 'start', { id, stake: 25 }, L, 'quota-accept-normal')
        L.eq('accepted image state', v.primary.accept25, state(accepted))
        const acceptedRows = rows(accepted)
        L.check('accepted due present', Boolean(QUOTA_KEY_SEAM.exactDueRow(accepted, id)), true, QUOTA_KEY_SEAM.dueKeySet(accepted, id))
        L.eq('exact length-four due key', [1, 'due', id, 'finish'], QUOTA_KEY_SEAM.exactDueRow(accepted, id)?.id ?? null)
        L.eq('exact four-slot due key chain', ['credited', 'finish', 'released', 'witness'].map(s => JSON.stringify([1, 'due', id, s])), QUOTA_KEY_SEAM.dueKeySet(accepted, id))
        L.check('accepted reserve present', Boolean(rowFor(accepted, 'reserve', id)), true, Boolean(rowFor(accepted, 'reserve', id)))
        fillerAbsent('ordinary accept persists no filler key', accepted)

        // Leg 2: quota cut on finish against that accepted image.
        const qf = await quota(d, a, t, 'finish', { id, fault: 'quota' }, L, 'quota-finish')
        L.eq('quota finish aborted', 'aborted', result(qf)?.kind)
        L.eq('native quota DOM error provenance finish', 'QuotaExceededError', qf?.error?.name ?? result(qf)?.error?.name ?? qf?.error?.nativeError?.name)
        L.eq('native quota finish tx abort observed', 'abort', qf?.completion?.event ?? result(qf)?.completion?.event)
        L.eq('quota finish raw rows unchanged', acceptedRows, rows(qf))
        L.eq('quota finish retains live due', 'live', QUOTA_KEY_SEAM.exactDueRow(qf, id)?.state)
        fillerAbsent('quota finish persists no filler key', qf)
    })

    // If restoration fails, withQuota rejects before any settlement dispatch.
    const settled = await call(d, a, t, 'finish', { id }, L, 'finish-after-quota')
    L.eq('final state after settle', v.primary.finish25, state(settled))
    fillerAbsent('settled image persists no filler key', settled)

    // A reopened snapshot must follow a real reload seam, not an in-process read.
    await reload(d, a, t, L, 'reload-after-quota-settle')
    const reopened = await call(d, a, t, 'snapshot', {}, L, 'snapshot-after-quota-settle')
    const dueRow = QUOTA_KEY_SEAM.exactDueRow(reopened, id)
    L.eq('reopened exact due key', [1, 'due', id, 'finish'], dueRow?.id ?? null)
    L.eq('reopened due closed', 'done', dueRow?.state)
    fillerAbsent('reopened image persists no filler key', reopened)
    const retained = RESTART_CONTRACT.terminal(reopened, id)
    if (dueRow?.state !== 'done' || !retained) throw new Error('reopened done due and terminal required after quota')
    const replay = await call(d, a, t, 'finish', { id: RESTART_CONTRACT.dueTarget(reopened, id) }, L, 'native-replay-after-reopen')
    L.eq('native replay matches retained terminal payload', true, RESTART_CONTRACT.sameEconomic(retained, result(replay)))
    L.eq('native replay leaves the full image unchanged', rows(reopened), rows(replay))
    L.eq('native replay immutable flag', true, replay?.result?.replay)
}, { nativeOnly: true })

// --- runner ---------------------------------------------------------------

export async function runAcceptance(driver, { vectors, filter, onCase } = {}) {
    if (!driver || typeof driver.call !== 'function') throw new TypeError('call(instance, tab, step, input) seam required')
    const v = vectors ?? VECTORS
    const results = []
    for (const entry of CASES) {
        if (filter && !filter(entry.name)) continue
        const L = ledger(entry.name)
        const started = Date.now()
        const out = { name: entry.name, status: 'PASS', assertions: L.assertions, receipts: L.receipts, error: null, durationMs: 0 }
        try { await entry.fn(driver, L, v) } catch (error) {
            out.status = 'FAIL'
            out.error = String(error?.stack || error)
            L.check(`${entry.name}: case completed`, false, 'no thrown error', out.error)
        }
        out.durationMs = Date.now() - started
        if (L.assertions.some(a => !a.pass)) out.status = 'FAIL'
        if (entry.nativeOnly && driver.native !== true && out.status === 'PASS') out.status = 'SKIP'
        results.push(out)
        if (typeof onCase === 'function') await onCase(out)
    }
    // A filter that selects nothing must never summarize as PASS: zero cases
    // is an unrun matrix, not a satisfied one. The same holds when every
    // selected case skipped: nothing executed, so nothing was verified.
    const executed = results.filter(r => r.status === 'PASS' || r.status === 'FAIL').length
    const summary = {
        status: executed === 0 || results.some(r => r.status === 'FAIL') ? 'FAIL' : 'PASS',
        cases: results.length,
        pass: results.filter(r => r.status === 'PASS').length,
        fail: results.filter(r => r.status === 'FAIL').length,
        skip: results.filter(r => r.status === 'SKIP').length,
        assertions: results.reduce((n, r) => n + r.assertions.length, 0),
        failedAssertions: results.flatMap(r => r.assertions.filter(a => !a.pass).map(a => ({ case: r.name, ...a }))),
        native: driver.native === true,
        unsupportedTier: driver.native === true ? 'none' : 'native-quota + native-restart (explicit SKIP)',
    }
    return { summary, results }
}

async function main(argv) {
    const flags = {}
    for (const arg of argv) {
        const m = /^--([^=]+)(?:=(.*))?$/.exec(arg)
        if (!m) throw new TypeError(`bad arg ${arg}`)
        flags[m[1]] = m[2] ?? true
    }
    if (flags.help) { process.stdout.write('Usage: node acceptance.mjs --driver=<path>\n'); return }
    if (!flags.driver) throw new TypeError('--driver=<path> required')
    const mod = await import(pathToFileURL(resolvePath(flags.driver)).href)
    const factory = mod.default ?? mod.createDriver ?? mod.driver
    const driver = typeof factory === 'function' ? await factory() : factory
    const report = await runAcceptance(driver, { vectors: await loadVectors(flags.oracle), filter: flags.filter ? n => n.includes(String(flags.filter)) : undefined })
    for (const r of report.results) {
        process.stdout.write(`[${r.status}] ${r.name} (${r.assertions.length} assertions, ${r.durationMs}ms)\n`)
        for (const a of r.assertions.filter(x => !x.pass)) process.stdout.write(`  FAIL ${a.name}: expected=${JSON.stringify(a.expected)} actual=${JSON.stringify(a.actual)}\n`)
        if (r.error) process.stdout.write(`  ERROR ${r.error}\n`)
    }
    process.stdout.write(`SUMMARY ${JSON.stringify(report.summary)}\n`)
    if (flags.json) process.stdout.write(`REPORT ${JSON.stringify(report)}\n`)
    // The exit code follows the aggregate status, not the failed-case count:
    // a zero-case or all-skipped run has fail === 0 but is not a PASS.
    if (report.summary.status !== 'PASS') process.exitCode = 1
}

if (process.argv[1] && resolvePath(process.argv[1]) === resolvePath(new URL(import.meta.url).pathname)) {
    main(process.argv.slice(2)).catch(e => { process.stderr.write(`[qa28-acceptance] FAIL: ${e.stack || e}\n`); process.exitCode = 1 })
}
