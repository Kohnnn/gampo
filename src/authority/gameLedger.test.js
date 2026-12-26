import { afterEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import {
    AUTHORITY_EXCLUDED_ROUTES,
    AUTHORITY_MIGRATED_BASE_GAMES,
    AUTHORITY_MIGRATED_GAMES,
    AUTHORITY_MIGRATED_ROUTES,
    AUTHORITY_MIGRATED_SLOT_TEMPLATES,
    AUTHORITY_TOTAL_PLAYABLE_ROUTES,
    isAuthorityMigratedGame,
    readAuthoritySnapshot,
    recordGameAuthorityFinal,
    resetGameAuthorityHandleForTests,
} from './gameLedger.js'
import { SLOT_TEMPLATE_ROUTES } from '../data/slotRoutes.js'
import { adaptAuthoritySnapshotToObservatory } from '../observatory/liveSessionBridge.js'

const prevIndexedDb = globalThis.indexedDB

afterEach(() => {
    resetGameAuthorityHandleForTests()
    globalThis.indexedDB = prevIndexedDb
})

describe('gameLedger 56-route Observatory authority bridge', () => {
    it('exports all 56 migrated fixed playable routes and excludes sportsbook without creating IDB', async () => {
        expect(AUTHORITY_MIGRATED_BASE_GAMES).toHaveLength(36)
        expect(AUTHORITY_MIGRATED_SLOT_TEMPLATES).toHaveLength(20)
        expect(AUTHORITY_MIGRATED_GAMES).toHaveLength(56)
        expect(new Set(AUTHORITY_MIGRATED_GAMES).size).toBe(56)
        expect(AUTHORITY_MIGRATED_ROUTES).toHaveLength(56)
        expect(new Set(AUTHORITY_MIGRATED_ROUTES).size).toBe(56)
        expect(AUTHORITY_TOTAL_PLAYABLE_ROUTES).toBe(57)
        expect(AUTHORITY_EXCLUDED_ROUTES).toEqual(['/sportsbook'])
        expect(AUTHORITY_MIGRATED_ROUTES).not.toContain('/sportsbook')

        for (const id of AUTHORITY_MIGRATED_BASE_GAMES) {
            expect(isAuthorityMigratedGame(id)).toBe(true)
            expect(AUTHORITY_MIGRATED_ROUTES).toContain(`/${id}`)
        }
        for (const route of SLOT_TEMPLATE_ROUTES) {
            expect(isAuthorityMigratedGame(route.id)).toBe(true)
            expect(AUTHORITY_MIGRATED_ROUTES).toContain(route.path)
        }

        expect(isAuthorityMigratedGame('sportsbook')).toBe(false)
        expect(isAuthorityMigratedGame('unknown-game')).toBe(false)

        const idb = new IDBFactory()
        globalThis.indexedDB = idb
        const ignored = await recordGameAuthorityFinal({
            gameId: 'sportsbook',
            roundId: 'sportsbook-1',
            stake: 10,
            payout: 20,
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

    it('settles all 56 migrated routes concurrently (including Cases, Packs, bonus buys, and zero-stake free spins) with replay idempotence and balanced reconciliation', async () => {
        const idb = new IDBFactory()
        globalThis.indexedDB = idb
        resetGameAuthorityHandleForTests()

        const plan = AUTHORITY_MIGRATED_GAMES.map((gameId, idx) => {
            if (gameId === 'vault-rush') return [gameId, 0, 12.5, { slotTemplate: gameId, freeSpin: true }]
            if (gameId === 'river-catcher') return [gameId, 0, 0, { slotTemplate: gameId, freeSpin: true }]
            if (gameId === 'mummy-cascade') return [gameId, 45, 90, { slotTemplate: gameId, bonusBuy: true }]
            if (gameId === 'cases') return [gameId, 7.2, 5.9, { caseId: 'crate-4001', rows: 3 }]
            if (gameId === 'packs') return [gameId, 15, 22.5, { tier: 'rare' }]
            if (gameId === 'poker') return [gameId, 100, 140, { mode: 'cash' }]
            const stake = 5
            const payout = idx % 3 === 0 ? 10 : idx % 3 === 1 ? 5 : 0
            return [gameId, stake, payout, { seq: idx + 1 }]
        })

        let runningBalance = 1000
        // Fire concurrently to exercise the serialized writeQueue across all 56 routes!
        const promises = plan.map(([gameId, stake, payout, extra], idx) => {
            const before = runningBalance
            runningBalance = Math.round((runningBalance - stake + payout) * 100) / 100
            return recordGameAuthorityFinal({
                gameId,
                roundId: `${gameId}-round-${idx + 1}`,
                label: gameId,
                stake,
                payout,
                balanceBeforeRound: before,
                selected: { gameId, ...extra },
            })
        })
        const results = await Promise.all(promises)
        expect(results.every(r => r?.kind === 'committed')).toBe(true)

        // Exact replays must coalesce without double-charging or bumping wallet revision.
        const casesIdx = plan.findIndex(([id]) => id === 'cases')
        const casesReplay = await recordGameAuthorityFinal({
            gameId: 'cases',
            roundId: `cases-round-${casesIdx + 1}`,
            label: 'cases',
            stake: 7.2,
            payout: 5.9,
            balanceBeforeRound: 1000,
            selected: { gameId: 'cases', caseId: 'crate-4001', rows: 3 },
        })
        expect(casesReplay?.kind).toBe('committed')
        expect(casesReplay?.replay).toBe(true)

        const mummyIdx = plan.findIndex(([id]) => id === 'mummy-cascade')
        const mummyReplay = await recordGameAuthorityFinal({
            gameId: 'mummy-cascade',
            roundId: `mummy-cascade-round-${mummyIdx + 1}`,
            label: 'mummy-cascade',
            stake: 45,
            payout: 90,
            balanceBeforeRound: 1000,
            selected: { gameId: 'mummy-cascade', slotTemplate: 'mummy-cascade', bonusBuy: true },
        })
        expect(mummyReplay?.kind).toBe('committed')
        expect(mummyReplay?.replay).toBe(true)

        const raw = await readAuthoritySnapshot(idb)
        expect(raw.hasDatabase).toBe(true)
        expect(raw.operations).toHaveLength(56)
        expect(raw.wallet).toMatchObject({ balance: runningBalance, revision: 56 })

        const view = adaptAuthoritySnapshotToObservatory(raw, { balanceCredits: runningBalance })
        expect(view.mode).toBe('authority-live')
        expect(view.authoritative).toBe(true)
        expect(view.authorityRoundCount).toBe(56)
        expect(view.distinctGames).toHaveLength(56)
        expect(view.migratedRoutes).toHaveLength(56)
        expect(view.totalPlayableRoutes).toBe(57)
        expect(view.excludedRoutes).toEqual(['/sportsbook'])
        expect(view.reconciliation.status).toBe('balanced')
        expect(view.reconciliation.residualCents).toBe(0)
        expect(view.incidents).toEqual([])
        expect(view.dashboard.overview.cards.accepted.value).toBe(56)
        expect(view.dashboard.overview.cards.settled.value).toBe(56)
        expect(view.dashboard.overview.cards.open.value).toBe(0)
    })

    it('records explicit cancel (void-refund) and cashout (surrender) exits with balanced reconciliation and no false push', async () => {
        const idb = new IDBFactory()
        globalThis.indexedDB = idb
        resetGameAuthorityHandleForTests()

        const voidRes = await recordGameAuthorityFinal({
            gameId: 'blackjack',
            roundId: 'bj-void-cancel-1',
            label: 'Blackjack',
            stake: 5,
            payout: 5,
            exitKind: 'cancel',
            balanceBeforeRound: 1000,
            selected: { voidReason: 'MANDATORY_DRAW_EXHAUSTED', recoveryAction: 'void-refund' },
        })
        expect(voidRes?.kind).toBe('committed')
        expect(voidRes?.value?.exitKind).toBe('cancel')

        const surrRes = await recordGameAuthorityFinal({
            gameId: 'blackjack',
            roundId: 'bj-surr-cashout-1',
            label: 'Blackjack',
            stake: 0.01,
            payout: 0.01,
            exitKind: 'cashout',
            balanceBeforeRound: 1000,
            selected: { hands: [{ result: { label: 'Surrender' } }] },
        })
        expect(surrRes?.kind).toBe('committed')
        expect(surrRes?.value?.exitKind).toBe('cashout')

        const raw = await readAuthoritySnapshot(idb)
        const view = adaptAuthoritySnapshotToObservatory(raw, { balanceCredits: 1000 })
        expect(view.reconciliation.status).toBe('balanced')
        expect(view.reconciliation.residualCents).toBe(0)
        expect(view.incidents).toEqual([])
        // Neither cancel nor surrender cashout should be falsely labeled as push in explorer details
        for (const round of view.explorer.rounds) {
            const settleEntry = round.timeline.find(e => e.phase === 'committed-terminal')
            expect(settleEntry?.details?.handResult).toBeUndefined()
        }
    })
})
