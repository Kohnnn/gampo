import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    CASES_PENDING_KEY,
    CASES_SETTLED_IDS_KEY,
    clearPendingCaseRound,
    hasSettledCaseRound,
    markSettledCaseRound,
    readPendingCaseRound,
    writePendingCaseRound,
} from './casePendingRecovery'
import { applyCaseAccounting } from './casesAnimation'
import CaseArt from './CaseArt'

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
        store = new Map()
        vi.stubGlobal('localStorage', {
            getItem: key => (store.has(key) ? store.get(key) : null),
            setItem: (key, value) => { store.set(key, String(value)) },
            removeItem: key => { store.delete(key) },
            clear: () => { store.clear() },
        })
    })

    afterEach(() => {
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

    it('handles corrupt JSON and malformed shapes safely without throwing or mutating unrelated keys', () => {
        store.set('gampo_credits', '992.8')
        store.set(CASES_PENDING_KEY, '{corrupt json')
        expect(readPendingCaseRound()).toBeNull()
        expect(store.get('gampo_credits')).toBe('992.8')

        store.set(CASES_PENDING_KEY, JSON.stringify({ id: '', picks: [] }))
        expect(readPendingCaseRound()).toBeNull()
    })

    it('fails closed on quota errors without throwing', () => {
        vi.stubGlobal('localStorage', {
            getItem: () => null,
            setItem: () => {
                const err = new Error('quota')
                err.name = 'QuotaExceededError'
                throw err
            },
            removeItem: () => {},
        })
        const ok = writePendingCaseRound({
            id: 'case-quota-1',
            caseData: { id: 'crate-4001', name: 'CS:GO Weapon Case', openPriceGc: 2.4 },
            rows: 1,
            stake: 2.4,
            picks: [makePick('s1', 1.5)],
            createdAt: 1,
        })
        expect(ok).toBe(false)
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
