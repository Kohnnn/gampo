import { afterEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import {
    AUTHORITY_MIGRATED_GAMES,
    isAuthorityMigratedGame,
    readAuthoritySnapshot,
    recordGameAuthorityFinal,
    resetGameAuthorityHandleForTests,
} from './gameLedger.js'
import { adaptAuthoritySnapshotToObservatory } from '../observatory/liveSessionBridge.js'

const prevIndexedDb = globalThis.indexedDB

afterEach(() => {
    resetGameAuthorityHandleForTests()
    globalThis.indexedDB = prevIndexedDb
})

describe('gameLedger multi-route Observatory authority bridge', () => {
    it('exports all 14 migrated core casino routes and ignores non-migrated games', async () => {
        expect(AUTHORITY_MIGRATED_GAMES).toHaveLength(14)
        for (const id of [
            'blackjack', 'roulette', 'baccarat', 'poker', 'mines', 'tower',
            'hilo', 'dice', 'crash', 'plinko', 'war', 'rps', 'videopoker', 'sicbo',
        ]) {
            expect(isAuthorityMigratedGame(id)).toBe(true)
        }
        expect(isAuthorityMigratedGame('slots')).toBe(false)
        expect(isAuthorityMigratedGame('unknown-game')).toBe(false)

        const idb = new IDBFactory()
        globalThis.indexedDB = idb
        const ignored = await recordGameAuthorityFinal({
            gameId: 'slots',
            roundId: 'slots-1',
            stake: 5,
            payout: 10,
            balanceBeforeRound: 1000,
        })
        expect(ignored).toBeNull()
        const snap = await readAuthoritySnapshot(idb)
        expect(snap.hasDatabase).toBe(false)
    })

    it('never opens or creates gampo_authority on readAuthoritySnapshot for fresh profiles', async () => {
        const openSpy = vi.fn()
        const fakeIdb = {
            databases: vi.fn(async () => []),
            open: openSpy,
        }
        const snap = await readAuthoritySnapshot(fakeIdb)
        expect(snap.hasDatabase).toBe(false)
        expect(openSpy).not.toHaveBeenCalled()
    })

    it('settles all 14 migrated routes sequentially into balanced Observatory reconciliation with replay idempotence', async () => {
        const idb = new IDBFactory()
        globalThis.indexedDB = idb
        resetGameAuthorityHandleForTests()

        const plan = [
            ['blackjack', 10, 25],
            ['roulette', 5, 10],
            ['baccarat', 5, 9.75],
            ['poker', 100, 140],
            ['mines', 5, 0],
            ['tower', 5, 7.5],
            ['hilo', 5, 10],
            ['dice', 5, 9.9],
            ['crash', 5, 0],
            ['plinko', 5, 5.5],
            ['war', 5, 10],
            ['rps', 5, 5],
            ['videopoker', 5, 10],
            ['sicbo', 5, 0],
        ]

        let runningBalance = 1000
        // Fire concurrently to also exercise the internal writeQueue serialization!
        const promises = plan.map(([gameId, stake, payout], idx) => {
            const before = runningBalance
            runningBalance = Math.round((runningBalance - stake + payout) * 100) / 100
            return recordGameAuthorityFinal({
                gameId,
                roundId: `${gameId}-round-${idx + 1}`,
                label: gameId,
                stake,
                payout,
                balanceBeforeRound: before,
                selected: { gameId, seq: idx + 1 },
            })
        })
        const results = await Promise.all(promises)
        expect(results.every(r => r?.kind === 'committed')).toBe(true)

        // Exact replay must coalesce without double-charging.
        const replay = await recordGameAuthorityFinal({
            gameId: 'dice',
            roundId: 'dice-round-8',
            label: 'dice',
            stake: 5,
            payout: 9.9,
            balanceBeforeRound: 1000,
            selected: { gameId: 'dice', seq: 8 },
        })
        expect(replay?.kind).toBe('committed')
        expect(replay?.replay).toBe(true)

        const raw = await readAuthoritySnapshot(idb)
        expect(raw.hasDatabase).toBe(true)
        expect(raw.operations).toHaveLength(14)
        expect(raw.wallet).toMatchObject({ balance: runningBalance, revision: 14 })

        const view = adaptAuthoritySnapshotToObservatory(raw, { balanceCredits: runningBalance })
        expect(view.mode).toBe('authority-live')
        expect(view.authoritative).toBe(true)
        expect(view.authorityRoundCount).toBe(14)
        expect(view.distinctGames).toHaveLength(14)
        expect(view.reconciliation.status).toBe('balanced')
        expect(view.reconciliation.residualCents).toBe(0)
        expect(view.incidents).toEqual([])
        expect(view.dashboard.overview.cards.accepted.value).toBe(14)
        expect(view.dashboard.overview.cards.settled.value).toBe(14)
        expect(view.dashboard.overview.cards.open.value).toBe(0)
    })
})
