import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    PLINKO_PENDING_KEY,
    PLINKO_SETTLED_IDS_KEY,
    addPendingPlinkoDrop,
    hasSettledPlinkoDrop,
    markSettledPlinkoDrop,
    readPendingPlinkoDrops,
    removePendingPlinkoDrop,
} from './plinkoPendingRecovery'
import { Ball, pad } from './engine/Ball'
import PlinkoEngine from './engine/PlinkoEngine'

describe('Plinko durable reload/restart recovery (QA033)', () => {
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

    it('ignores corrupt pending data and caps settled IDs at 128', () => {
        store.set(PLINKO_PENDING_KEY, '{not-json')
        expect(readPendingPlinkoDrops()).toEqual([])

        store.set(PLINKO_PENDING_KEY, JSON.stringify([{ id: '', cost: -1 }, null, 'bad']))
        expect(readPendingPlinkoDrops()).toEqual([])

        for (let i = 0; i < 140; i += 1) markSettledPlinkoDrop(`p-${i}`)
        expect(JSON.parse(store.get(PLINKO_SETTLED_IDS_KEY))).toHaveLength(128)
        expect(hasSettledPlinkoDrop('p-139')).toBe(true)
        expect(hasSettledPlinkoDrop('p-0')).toBe(false)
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
