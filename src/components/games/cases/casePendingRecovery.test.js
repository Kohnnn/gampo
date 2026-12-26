import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import {
    CASES_PENDING_KEY,
    CASES_SETTLED_IDS_KEY,
    clearPendingCaseRound,
    hasSettledCaseRound,
    markSettledCaseRound,
    readPendingCaseRound,
    resetCaseRecoveryFallbackForTests,
    writePendingCaseRound,
} from './casePendingRecovery'
import { applyCaseAccounting } from './casesAnimation'
import CaseArt from './CaseArt'
import {
    readAuthoritySnapshot,
    recordGameAuthorityFinal,
    resetGameAuthorityHandleForTests,
} from '../../../authority/gameLedger'
import { adaptAuthoritySnapshotToObservatory } from '../../../observatory/liveSessionBridge'

const prevIndexedDb = globalThis.indexedDB

function makePick(skinId, valueGc, openPriceGc = 2.4) {
    return {
        skinId,
        id: skinId,
        name: `Skin ${skinId}`,
        rarity: 'Mil-Spec',
        color: '#4b69ff',
        multiplier: Number((valueGc / openPriceGc).toFixed(2)),
        valueGc,
        openPriceGc,
        wear: 'Field-Tested',
        statTrak: false,
        souvenir: false,
    }
}

describe('Cases durable reload/restart recovery (QA040)', () => {
    let store

    beforeEach(() => {
        resetCaseRecoveryFallbackForTests()
        resetGameAuthorityHandleForTests()
        store = new Map()
        vi.stubGlobal('localStorage', {
            getItem: key => (store.has(key) ? store.get(key) : null),
            setItem: (key, value) => { store.set(key, String(value)) },
            removeItem: key => { store.delete(key) },
            clear: () => { store.clear() },
        })
    })

    afterEach(() => {
        resetCaseRecoveryFallbackForTests()
        resetGameAuthorityHandleForTests()
        globalThis.indexedDB = prevIndexedDb
        vi.unstubAllGlobals()
    })

    it('persists, recovers, and idempotently settles a Multi x3 pending round exactly once', () => {
        const pending = {
            id: 'case-round-multi-1',
            caseData: { id: 'crate-4001', name: 'CS:GO Weapon Case', openPriceGc: 2.4 },
            rows: 3,
            stake: 7.2,
            picks: [makePick('s1', 1.25), makePick('s2', 4.5), makePick('s3', 2.0)],
            createdAt: 1700000000000,
        }
        expect(writePendingCaseRound(pending)).toBe(true)

        // Simulate reload: fresh read from persisted storage recovers exact targets.
        const recovered = readPendingCaseRound()
        expect(recovered).toMatchObject({
            id: 'case-round-multi-1',
            rows: 3,
            stake: 7.2,
        })
        expect(recovered.picks).toHaveLength(3)

        const addWinnings = vi.fn()
        const recordDrop = vi.fn()
        const recordProgressCaseDrop = vi.fn()
        const record = vi.fn()
        const finish = vi.fn()

        const first = applyCaseAccounting(recovered, {
            addWinnings,
            collection: { recordDrop },
            recordProgressCaseDrop,
            session: { record },
            machine: { finish },
            skipped: true,
        })
        expect(first).not.toBeNull()
        expect(first.totalReturn).toBe(7.75)
        expect(first.profit).toBe(0.55)
        expect(addWinnings).toHaveBeenCalledExactlyOnceWith(7.75, 'Cases return')
        expect(recordDrop).toHaveBeenCalledTimes(3)
        expect(recordProgressCaseDrop).toHaveBeenCalledTimes(3)
        expect(record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            id: 'case-round-multi-1',
            betAmount: 7.2,
            profit: 0.55,
        }))
        expect(readPendingCaseRound()).toBeNull()
        expect(hasSettledCaseRound('case-round-multi-1')).toBe(true)

        // Replay of the exact same round object after reload must be a no-op.
        const replay = applyCaseAccounting({ ...pending, settled: false }, {
            addWinnings,
            collection: { recordDrop },
            recordProgressCaseDrop,
            session: { record },
            machine: { finish },
            skipped: true,
        })
        expect(replay).toBeNull()
        expect(addWinnings).toHaveBeenCalledTimes(1)
        expect(recordDrop).toHaveBeenCalledTimes(3)
        expect(record).toHaveBeenCalledTimes(1)
    })

    it('handles corrupt JSON, mismatched row counts, and legacy keys safely without throwing or mutating unrelated keys', () => {
        store.set('gampo_credits', '992.8')
        store.set('gampo_history', JSON.stringify([{ id: 'tx-1', type: 'bet', amount: -7.2 }]))
        store.set('gampo_cases_drops', JSON.stringify([{ id: 'legacy-drop-1' }]))
        store.set('gampo_cases_collection', JSON.stringify({ legacy: true }))
        store.set('gampo_cases_drops_v2', JSON.stringify([{ dropId: 'v2-1' }]))
        store.set(CASES_PENDING_KEY, '{corrupt json')
        expect(readPendingCaseRound()).toBeNull()
        expect(store.get('gampo_credits')).toBe('992.8')
        expect(JSON.parse(store.get('gampo_cases_drops'))).toEqual([{ id: 'legacy-drop-1' }])
        expect(JSON.parse(store.get('gampo_cases_collection'))).toEqual({ legacy: true })
        expect(JSON.parse(store.get('gampo_cases_drops_v2'))).toEqual([{ dropId: 'v2-1' }])

        store.set(CASES_PENDING_KEY, JSON.stringify({ id: '', picks: [] }))
        expect(readPendingCaseRound()).toBeNull()

        // Truncated picks where picks.length !== rows must be rejected cleanly.
        store.set(CASES_PENDING_KEY, JSON.stringify({
            id: 'truncated-1',
            caseData: { id: 'crate-4001', name: 'CS:GO Weapon Case', openPriceGc: 2.4 },
            rows: 3,
            stake: 7.2,
            picks: [makePick('s1', 1.25)],
            createdAt: 1,
        }))
        expect(readPendingCaseRound()).toBeNull()
    })

    it('fails closed on quota and unavailable storage while blocking same-session replay', () => {
        for (const errName of ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED']) {
            resetCaseRecoveryFallbackForTests()
            vi.stubGlobal('localStorage', {
                getItem: () => null,
                setItem: () => {
                    const err = new Error('quota')
                    err.name = errName
                    throw err
                },
                removeItem: () => {},
            })
            const round = {
                id: `case-quota-${errName}`,
                caseData: { id: 'crate-4001', name: 'CS:GO Weapon Case', openPriceGc: 2.4 },
                rows: 1,
                stake: 2.4,
                picks: [makePick('s1', 1.5)],
                createdAt: 1,
            }
            expect(writePendingCaseRound(round)).toBe(false)

            const sink = {
                addWinnings: vi.fn(),
                collection: { recordDrop: vi.fn() },
                recordProgressCaseDrop: vi.fn(),
                session: { record: vi.fn() },
                machine: { finish: vi.fn() },
            }
            // First settlement runs even when storage throws; replay with cloned object is blocked via fallback ledger.
            expect(applyCaseAccounting({ ...round, settled: false }, sink)).not.toBeNull()
            expect(hasSettledCaseRound(round.id)).toBe(true)
            expect(applyCaseAccounting({ ...round, settled: false }, sink)).toBeNull()
            expect(sink.addWinnings).toHaveBeenCalledTimes(1)
            expect(sink.collection.recordDrop).toHaveBeenCalledTimes(1)
            expect(sink.session.record).toHaveBeenCalledTimes(1)
        }

        // Unavailable localStorage (SecurityError) fails closed without throwing.
        resetCaseRecoveryFallbackForTests()
        vi.stubGlobal('localStorage', {
            getItem: () => {
                const err = new Error('denied')
                err.name = 'SecurityError'
                throw err
            },
            setItem: () => {
                const err = new Error('denied')
                err.name = 'SecurityError'
                throw err
            },
            removeItem: () => {
                const err = new Error('denied')
                err.name = 'SecurityError'
                throw err
            },
        })
        expect(readPendingCaseRound()).toBeNull()
        expect(markSettledCaseRound('sec-case-1')).toBe(false)
        expect(hasSettledCaseRound('sec-case-1')).toBe(true)
        expect(clearPendingCaseRound('sec-case-1')).toBe(false)
    })

    it('reconciles Single x1, Multi x3, Multi x5, and Bulk x10 reveal/unmount races and authority settlement parity', async () => {
        const idb = new IDBFactory()
        globalThis.indexedDB = idb
        let credits = 1000
        let totalDrops = 0

        for (const rows of [1, 3, 5, 10]) {
            const stake = Number((rows * 2.4).toFixed(2))
            const picks = Array.from({ length: rows }, (_, idx) => makePick(`r${rows}-s${idx}`, Number((1.5 + idx * 0.25).toFixed(2))))
            const round = {
                id: `case-race-${rows}`,
                caseData: { id: 'crate-4001', name: 'CS:GO Weapon Case', openPriceGc: 2.4 },
                rows,
                stake,
                picks,
                createdAt: rows,
            }
            const before = credits
            credits = Number((credits - stake).toFixed(2))
            expect(writePendingCaseRound(round)).toBe(true)

            const addWinnings = vi.fn(amt => { credits = Number((credits + amt).toFixed(2)) })
            const recordDrop = vi.fn(() => { totalDrops += 1 })
            const recordProgressCaseDrop = vi.fn()
            const record = vi.fn()
            const finish = vi.fn()
            const sink = {
                addWinnings,
                collection: { recordDrop },
                recordProgressCaseDrop,
                session: { record },
                machine: { finish },
                skipped: false,
            }

            // Simulate reveal + simultaneous unmount teardown racing on the exact same pending round.
            const liveRef = { ...readPendingCaseRound(), settled: false }
            const r1 = applyCaseAccounting(liveRef, sink)
            const r2 = applyCaseAccounting(liveRef, { ...sink, skipped: true })
            expect(r1).not.toBeNull()
            expect(r2).toBeNull()
            expect(recordDrop).toHaveBeenCalledTimes(rows)
            expect(recordProgressCaseDrop).toHaveBeenCalledTimes(rows)
            expect(record).toHaveBeenCalledTimes(1)

            await recordGameAuthorityFinal({
                gameId: 'cases',
                roundId: `cases-${round.id}`,
                label: 'cases',
                stake,
                payout: r1.totalReturn,
                balanceBeforeRound: before,
                selected: { gameId: 'cases', rows, caseId: 'crate-4001' },
            })
        }

        expect(totalDrops).toBe(1 + 3 + 5 + 10)
        const snap = await readAuthoritySnapshot(idb)
        expect(snap.operations).toHaveLength(4)
        expect(snap.wallet).toMatchObject({ balance: credits, revision: 4 })
        const view = adaptAuthoritySnapshotToObservatory(snap, { balanceCredits: credits })
        expect(view.reconciliation.status).toBe('balanced')
        expect(view.reconciliation.residualCents).toBe(0)
        expect(view.incidents).toEqual([])
    })

    it('only clears matching pending ID and caps settled-id history', () => {
        writePendingCaseRound({
            id: 'round-a',
            caseData: { id: 'crate-4001', name: 'Case', openPriceGc: 2.4 },
            rows: 1,
            stake: 2.4,
            picks: [makePick('s1', 1.2)],
            createdAt: 1,
        })
        expect(clearPendingCaseRound('round-b')).toBe(false)
        expect(readPendingCaseRound()?.id).toBe('round-a')
        expect(clearPendingCaseRound('round-a')).toBe(true)
        expect(readPendingCaseRound()).toBeNull()

        for (let i = 0; i < 80; i += 1) markSettledCaseRound(`id-${i}`)
        const saved = JSON.parse(store.get(CASES_SETTLED_IDS_KEY))
        expect(saved).toHaveLength(64)
        expect(hasSettledCaseRound('id-79')).toBe(true)
        expect(hasSettledCaseRound('id-0')).toBe(false)
    })
})

describe('Cases art loading and stable fallback box (QA037 / QA039)', () => {
    it('supports eager loading override for reel prize tiles and keeps lazy default', () => {
        const lazyHtml = renderToStaticMarkup(React.createElement(CaseArt, { src: '/img/a.png', alt: 'Skin A' }))
        const eagerHtml = renderToStaticMarkup(React.createElement(CaseArt, { src: '/img/b.png', alt: 'Skin B', loading: 'eager' }))
        expect(lazyHtml).toContain('loading="lazy"')
        expect(eagerHtml).toContain('loading="eager"')
    })

    it('removes 36px min-width/min-height inflation from fallback box and centers carousel pointer', () => {
        const css = readFileSync(fileURLToPath(new URL('./cases.css', import.meta.url)), 'utf8')
        const fallbackBlock = css.slice(css.indexOf('.cases-art.cases-art-fallback'))
        expect(fallbackBlock).toContain('min-width: 0;')
        expect(fallbackBlock).toContain('min-height: 0;')
        expect(fallbackBlock).not.toContain('min-width: 36px')

        const pointerStart = css.indexOf('.cases-carousel-pointer {')
        const pointerBlock = css.slice(pointerStart, css.indexOf('}', pointerStart))
        expect(pointerBlock).toContain('transform: translateX(-50%);')
    })
})
