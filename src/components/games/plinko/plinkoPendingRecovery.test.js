import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import {
    PLINKO_PENDING_KEY,
    PLINKO_SETTLED_IDS_KEY,
    addPendingPlinkoDrop,
    hasSettledPlinkoDrop,
    markSettledPlinkoDrop,
    readPendingPlinkoDrops,
    removePendingPlinkoDrop,
    resetPlinkoRecoveryFallbackForTests,
} from './plinkoPendingRecovery'
import { plinkoReturn } from './PlinkoGame'
import { PLINKO_BALLS } from './plinkoRtp'
import { Ball, pad } from './engine/Ball'
import PlinkoEngine from './engine/PlinkoEngine'
import {
    readAuthoritySnapshot,
    recordGameAuthorityFinal,
    resetGameAuthorityHandleForTests,
} from '../../../authority/gameLedger'
import { adaptAuthoritySnapshotToObservatory } from '../../../observatory/liveSessionBridge'

const prevIndexedDb = globalThis.indexedDB

describe('Plinko durable reload/restart recovery (QA033)', () => {
    let store

    beforeEach(() => {
        resetPlinkoRecoveryFallbackForTests()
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
        resetPlinkoRecoveryFallbackForTests()
        resetGameAuthorityHandleForTests()
        globalThis.indexedDB = prevIndexedDb
        vi.unstubAllGlobals()
    })

    it('persists multiple in-flight drops, removes individually, and tracks settled IDs', () => {
        const dropA = {
            id: 'plinko-1',
            betAmount: 1,
            cost: 1,
            ballType: 'basic',
            ballBonus: 1,
            rows: 12,
            risk: 'medium',
            binIndex: 4,
            multiplier: 1.1,
            createdAt: 1,
        }
        const dropB = {
            id: 'plinko-2',
            betAmount: 1,
            cost: 20,
            ballType: 'sapphire',
            ballBonus: 20,
            rows: 12,
            risk: 'medium',
            binIndex: 0,
            multiplier: 33,
            createdAt: 2,
        }
        expect(addPendingPlinkoDrop(dropA)).toBe(true)
        expect(addPendingPlinkoDrop(dropB)).toBe(true)
        expect(readPendingPlinkoDrops().map(d => d.id)).toEqual(['plinko-1', 'plinko-2'])

        markSettledPlinkoDrop('plinko-1')
        removePendingPlinkoDrop('plinko-1')
        expect(hasSettledPlinkoDrop('plinko-1')).toBe(true)
        expect(readPendingPlinkoDrops().map(d => d.id)).toEqual(['plinko-2'])

        removePendingPlinkoDrop('plinko-2')
        expect(store.has(PLINKO_PENDING_KEY)).toBe(false)
    })

    it('ignores corrupt pending data, deduplicates IDs, rejects out-of-range bins, and caps settled IDs at 128', () => {
        store.set('gampo_credits', '940.5')
        store.set('gampo_history', JSON.stringify([{ id: 'h-1', type: 'bet', amount: -20 }]))
        store.set('gampo_history_plinko', JSON.stringify([{ id: 'prev-1', betAmount: 5, profit: 0.5 }]))
        store.set(PLINKO_PENDING_KEY, '{not-json')
        expect(readPendingPlinkoDrops()).toEqual([])
        expect(store.get('gampo_credits')).toBe('940.5')
        expect(JSON.parse(store.get('gampo_history'))).toHaveLength(1)
        expect(JSON.parse(store.get('gampo_history_plinko'))).toHaveLength(1)

        const validDrop = {
            id: 'dup-1',
            betAmount: 1,
            cost: 20,
            ballType: 'sapphire',
            ballBonus: 20,
            rows: 12,
            risk: 'medium',
            binIndex: 6,
            multiplier: 0.3,
            createdAt: 10,
        }
        store.set(PLINKO_PENDING_KEY, JSON.stringify([
            { id: '', cost: -1 },
            null,
            'bad',
            { ...validDrop, id: 'oob-bin', binIndex: 13 },
            validDrop,
            { ...validDrop, multiplier: 99 },
        ]))
        const recovered = readPendingPlinkoDrops()
        expect(recovered).toHaveLength(1)
        expect(recovered[0]).toMatchObject({ id: 'dup-1', binIndex: 6, multiplier: 0.3 })

        for (let i = 0; i < 140; i += 1) markSettledPlinkoDrop(`p-${i}`)
        expect(JSON.parse(store.get(PLINKO_SETTLED_IDS_KEY))).toHaveLength(128)
        expect(hasSettledPlinkoDrop('p-139')).toBe(true)
        expect(hasSettledPlinkoDrop('p-0')).toBe(false)
    })

    it('fails closed on QuotaExceededError, NS_ERROR_DOM_QUOTA_REACHED, and unavailable storage while blocking same-session replay', () => {
        for (const errName of ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED']) {
            resetPlinkoRecoveryFallbackForTests()
            vi.stubGlobal('localStorage', {
                getItem: () => null,
                setItem: () => {
                    const err = new Error('quota')
                    err.name = errName
                    throw err
                },
                removeItem: () => {},
            })
            expect(addPendingPlinkoDrop({
                id: `q-${errName}`,
                betAmount: 1,
                cost: 1,
                ballType: 'normal',
                ballBonus: 1,
                rows: 12,
                risk: 'medium',
                binIndex: 5,
                multiplier: 1.1,
                createdAt: 1,
            })).toBe(false)
            expect(markSettledPlinkoDrop(`q-${errName}`)).toBe(false)
            // In-memory fallback still blocks duplicate settlement during quota exhaustion.
            expect(hasSettledPlinkoDrop(`q-${errName}`)).toBe(true)
        }

        // Unavailable localStorage (SecurityError getter throw) must never throw.
        resetPlinkoRecoveryFallbackForTests()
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
        expect(readPendingPlinkoDrops()).toEqual([])
        expect(markSettledPlinkoDrop('sec-1')).toBe(false)
        expect(hasSettledPlinkoDrop('sec-1')).toBe(true)
        expect(removePendingPlinkoDrop('sec-1')).toBe(false)
    })

    it('reconciles multi-ball mount recovery balanceBeforeRound into gampo_authority with zero drift', async () => {
        const idb = new IDBFactory()
        globalThis.indexedDB = idb

        // Start at 1000.00 GC; two Sapphire (+5 batch) drops of 20 GC each debited to 960.00 GC before restart.
        let credits = 960.00
        const drops = [
            { id: 'pl-rec-1', betAmount: 1, cost: 20, ballType: 'sapphire', ballBonus: 20, rows: 12, risk: 'medium', binIndex: 4, multiplier: 1.1, createdAt: 1 },
            { id: 'pl-rec-2', betAmount: 1, cost: 20, ballType: 'sapphire', ballBonus: 20, rows: 12, risk: 'medium', binIndex: 6, multiplier: 0.5, createdAt: 2 },
        ]
        for (const d of drops) addPendingPlinkoDrop(d)
        const pending = readPendingPlinkoDrops()

        for (let i = 0; i < pending.length; i += 1) {
            const drop = pending[i]
            const remainingStake = pending.slice(i + 1).reduce((sum, item) => sum + item.cost, 0)
            const mult = Number((drop.multiplier * drop.ballBonus).toFixed(4))
            const { returnAmount, profit } = plinkoReturn(drop.betAmount, mult, drop.cost)
            credits = Math.round((credits + returnAmount) * 100) / 100
            const balanceBeforeRound = Math.round(Math.max(drop.cost, credits + remainingStake - profit) * 100) / 100
            await recordGameAuthorityFinal({
                gameId: 'plinko',
                roundId: `plinko-${drop.id}`,
                label: 'plinko',
                stake: drop.cost,
                payout: returnAmount,
                balanceBeforeRound,
                selected: { gameId: 'plinko', binIndex: drop.binIndex, recovered: true },
            })
            markSettledPlinkoDrop(drop.id)
            removePendingPlinkoDrop(drop.id)
        }

        // Opening 1000 - 40 + (22 + 10) = 992.00 GC in both legacy credits and gampo_authority.
        expect(credits).toBe(992)
        const snap = await readAuthoritySnapshot(idb)
        expect(snap.wallet).toMatchObject({ balance: 992, revision: 2 })
        const view = adaptAuthoritySnapshotToObservatory(snap, { balanceCredits: credits })
        expect(view.reconciliation.status).toBe('balanced')
        expect(view.reconciliation.residualCents).toBe(0)
        expect(view.incidents).toEqual([])
    })
})

describe('Plinko QA001 batch arithmetic, partial affordability, and phantom-ball rejection', () => {
    it('reconciles standard & premium +5/+10/+25 batches against independent integer-cent arithmetic with zero negative balances', () => {
        const sampleMultipliers = [0.3, 0.5, 1.1, 1.4, 3.0, 0.3, 1.1, 0.5, 0.3, 1.4]
        const cases = [
            { ballId: 'normal', count: 5, openingCents: 100000, expectedAccepted: 5 },
            { ballId: 'normal', count: 10, openingCents: 100000, expectedAccepted: 10 },
            { ballId: 'normal', count: 25, openingCents: 100000, expectedAccepted: 25 },
            { ballId: 'sapphire', count: 5, openingCents: 100000, expectedAccepted: 5 },
            { ballId: 'sapphire', count: 10, openingCents: 100000, expectedAccepted: 10 },
            { ballId: 'sapphire', count: 25, openingCents: 100000, expectedAccepted: 25 },
            { ballId: 'bronze', count: 10, openingCents: 100000, expectedAccepted: 10 },
            { ballId: 'ruby', count: 5, openingCents: 100000, expectedAccepted: 5 },
            // Partial & zero affordability boundary cases
            { ballId: 'normal', count: 5, openingCents: 210, expectedAccepted: 2 },
            { ballId: 'sapphire', count: 10, openingCents: 4010, expectedAccepted: 2 },
            { ballId: 'normal', count: 5, openingCents: 50, expectedAccepted: 0 },
            { ballId: 'sapphire', count: 25, openingCents: 1999, expectedAccepted: 0 },
            { ballId: 'normal', count: 5, openingCents: 500, expectedAccepted: 5 },
        ]

        for (const tc of cases) {
            const ball = PLINKO_BALLS.find(b => b.id === tc.ballId)
            expect(ball).toBeTruthy()
            const costCents = Math.round(1 * ball.cost * 100)
            let balanceCents = tc.openingCents
            let acceptedDebitsCents = 0
            let creditedReturnsCents = 0
            let acceptedCount = 0
            let settledCount = 0

            // Simulate simultaneous batch admissions before landings (strict affordability gate)
            const inFlight = []
            for (let i = 0; i < tc.count; i += 1) {
                if (costCents > balanceCents || costCents <= 0) continue
                balanceCents -= costCents
                expect(balanceCents).toBeGreaterThanOrEqual(0)
                acceptedDebitsCents += costCents
                acceptedCount += 1
                inFlight.push(sampleMultipliers[i % sampleMultipliers.length])
            }
            expect(acceptedCount).toBe(tc.expectedAccepted)

            for (const rawMult of inFlight) {
                const mult = Number((rawMult * ball.bonus).toFixed(4))
                const { returnAmount, profit } = plinkoReturn(1, mult, costCents / 100)
                const returnCents = Math.round(returnAmount * 100)
                const profitCents = Math.round(profit * 100)
                expect(returnCents - costCents).toBe(profitCents)
                balanceCents += returnCents
                creditedReturnsCents += returnCents
                settledCount += 1
            }

            expect(settledCount).toBe(acceptedCount)
            expect(balanceCents).toBe(tc.openingCents - acceptedDebitsCents + creditedReturnsCents)
            expect(balanceCents).toBeGreaterThanOrEqual(0)
        }
    })
})

describe('Plinko ball sink safety and non-center fallback (QA001 / QA008)', () => {
    it('settles a ball that escapes horizontally past outer sinks instead of falling forever', () => {
        const finished = vi.fn()
        const sinks = [
            { x: 100, y: 520, width: 40, height: 28 },
            { x: 140, y: 520, width: 40, height: 28 },
            { x: 180, y: 520, width: 40, height: 28 },
        ]
        // Drop far outside the rightmost sink (x = 750)
        const ball = new Ball(pad(750), pad(500), 8, '#fff', null, [], sinks, finished, pad(1), 0.4, 0.8)
        for (let i = 0; i < 40 && !ball.isFinished(); i += 1) ball.update()
        expect(ball.isFinished()).toBe(true)
        expect(finished).toHaveBeenCalledExactlyOnceWith(2)
    })

    it('offsets fallback drop X off exact board center so top center pin never traps balls', () => {
        const ctx = { setTransform: vi.fn(), drawImage: vi.fn(), clearRect: vi.fn() }
        const canvas = {
            width: 760,
            height: 570,
            clientWidth: 760,
            clientHeight: 570,
            style: {},
            getContext: () => ctx,
            getBoundingClientRect: () => ({ width: 760, height: 570 }),
        }
        vi.stubGlobal('window', { devicePixelRatio: 1 })
        const engine = new PlinkoEngine(canvas, { rowCount: 12 })
        engine.outcomesByRow = {}
        const dropX = engine._getDropXForBin(6)
        expect(dropX).not.toBe(pad(PlinkoEngine.WIDTH / 2))
        engine.stop()
        vi.unstubAllGlobals()
    })
})
