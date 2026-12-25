import { describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import {
    adaptAuthoritySnapshotToObservatory,
    adaptLegacyHistoryToObservatory,
    buildBlackjackReferenceSample,
} from './index.js'
import {
    readBlackjackAuthoritySnapshot,
    recordBlackjackAuthorityFinal,
    resetBlackjackAuthorityHandleForTests,
} from '../authority/blackjackLedger.js'

describe('liveSessionBridge', () => {
    it('projects empty local history safely without fabricating authority facts', () => {
        const snap = adaptLegacyHistoryToObservatory({ alltimeHistory: [], sessionHistory: [], balanceCredits: 1000 })
        expect(snap.mode).toBe('legacy-partial')
        expect(snap.authoritative).toBe(false)
        expect(snap.legacyRoundCount).toBe(0)
        expect(snap.blackjackRounds).toEqual([])
        expect(snap.cut.streams.authority).toEqual([])
        expect(snap.dashboard.overview.cards.accepted.value).toBeNull()
        expect(snap.reconciliation.status).not.toBe('balanced')
        expect(snap.capabilities.length).toBeGreaterThanOrEqual(4)
    })

    it('adapts legacy pnl entries into schema-v1 legacy-game events with exact integer cents', () => {
        const snap = adaptLegacyHistoryToObservatory({
            alltimeHistory: [
                { ts: 1700000000000, gameId: 'blackjack', betAmount: 10, profit: 15, label: 'BJ natural' },
                { ts: 1700000005000, gameId: 'dice', betAmount: 5, profit: -5, label: 'Roll' },
            ],
            sessionHistory: [{ ts: 1700000005000, gameId: 'dice', betAmount: 5, profit: -5 }],
            balanceCredits: 1010,
        })
        expect(snap.legacyRoundCount).toBe(2)
        expect(snap.blackjackRounds).toHaveLength(1)
        expect(snap.blackjackRounds[0]).toMatchObject({ gameId: 'blackjack', stakeCents: 1000, netCents: 1500 })
        expect(snap.cut.streams.legacyGame).toHaveLength(2)
        expect(snap.cut.streams.legacyGame[0].payload).toMatchObject({
            gameId: 'blackjack',
            stakeCents: 1000,
            netCents: 1500,
        })
    })

    it('builds a deterministic synthetic Blackjack reference slice with explorer, incidents, and balanced reconciliation', () => {
        const ref = buildBlackjackReferenceSample()
        expect(ref.mode).toBe('synthetic-reference')
        expect(ref.authoritative).toBe(false)
        expect(ref.explorer.rounds).toHaveLength(3)
        expect(ref.reconciliation?.status).toBe('balanced')
        expect(ref.reconciliation?.residualCents).toBe(0)
        expect(ref.dashboard.overview.cards.accepted.value).toBe(3)
        expect(ref.dashboard.overview.cards.settled.value).toBe(2)
        expect(ref.dashboard.overview.cards.open.value).toBe(1)
        expect(ref.incidents.length).toBeGreaterThanOrEqual(1)
        expect(ref.math.rounds.count).toBe(2)
    })

    it('never calls indexedDB.open when gampo_authority is absent', async () => {
        const openSpy = vi.fn()
        const fakeFactory = {
            databases: vi.fn(async () => [{ name: 'unrelated_db', version: 1 }]),
            open: openSpy,
        }
        const raw = await readBlackjackAuthoritySnapshot(fakeFactory)
        expect(openSpy).not.toHaveBeenCalled()
        expect(raw).toEqual({
            hasDatabase: false,
            storageError: null,
            meta: null,
            wallet: null,
            operations: [],
            rounds: [],
            finals: [],
        })

        const view = adaptAuthoritySnapshotToObservatory(raw, { balanceCredits: 1000 })
        expect(view.mode).toBe('authority-live')
        expect(view.authoritative).toBe(true)
        expect(view.hasDatabase).toBe(false)
        expect(view.authorityRoundCount).toBe(0)
        expect(view.explorer.rounds).toEqual([])
        expect(view.reconciliation.status).not.toBe('balanced')
    })

    it('projects settled Blackjack authority finals into balanced live reconciliation', async () => {
        const prevIndexedDb = globalThis.indexedDB
        const idb = new IDBFactory()
        globalThis.indexedDB = idb
        resetBlackjackAuthorityHandleForTests()
        try {
            const first = await recordBlackjackAuthorityFinal({
                roundId: 'bj-live-1',
                stake: 5,
                payout: 10,
                balanceBeforeRound: 1000,
                selected: { hands: [{ result: 'win', wager: 5 }], insurance: 0 },
            })
            expect(first?.kind).toBe('committed')

            const second = await recordBlackjackAuthorityFinal({
                roundId: 'bj-live-2',
                stake: 10,
                payout: 0,
                balanceBeforeRound: 1005,
                selected: { hands: [{ result: 'loss', wager: 10 }], insurance: 0 },
            })
            expect(second?.kind).toBe('committed')

            const raw = await readBlackjackAuthoritySnapshot(idb)
            expect(raw.hasDatabase).toBe(true)
            expect(raw.storageError).toBeNull()
            expect(raw.operations).toHaveLength(2)
            expect(raw.finals).toHaveLength(2)
            expect(raw.wallet).toMatchObject({ balance: 995, revision: 2 })

            const view = adaptAuthoritySnapshotToObservatory(raw, { balanceCredits: 995 })
            expect(view.mode).toBe('authority-live')
            expect(view.authoritative).toBe(true)
            expect(view.hasDatabase).toBe(true)
            expect(view.authorityRoundCount).toBe(2)
            expect(view.explorer.rounds).toHaveLength(2)
            expect(view.explorer.rounds[0]).toMatchObject({
                roundId: 'e1:round:bj-live-1',
                disposition: 'settled',
                acceptedStakeCents: 500,
                committedGrossCents: 1000,
            })
            expect(view.explorer.rounds[1]).toMatchObject({
                roundId: 'e1:round:bj-live-2',
                disposition: 'settled',
                acceptedStakeCents: 1000,
                committedGrossCents: 0,
            })
            expect(view.reconciliation.status).toBe('balanced')
            expect(view.reconciliation.residualCents).toBe(0)
            expect(view.incidents).toEqual([])
            expect(view.dashboard.overview.cards.accepted.value).toBe(2)
            expect(view.dashboard.overview.cards.settled.value).toBe(2)
            expect(view.dashboard.overview.cards.open.value).toBe(0)
            expect(view.dashboard.overview.cards.net.value).toBe(-500)
            expect(view.math).toBeNull()
        } finally {
            resetBlackjackAuthorityHandleForTests()
            globalThis.indexedDB = prevIndexedDb
        }
    })

    it('downgrades non-consecutive authority revisions to partial coverage instead of claiming balanced reconciliation', () => {
        const view = adaptAuthoritySnapshotToObservatory({
            hasDatabase: true,
            storageError: null,
            meta: { id: 'current', epoch: 'e1', nextSequence: 2, writerSessionId: 'bj-gap' },
            wallet: { id: 'current', balance: 1005, revision: 2 },
            operations: [
                {
                    id: 'e1\u0000bj-gap-2',
                    sequence: 1,
                    revision: 2,
                    roundId: 'e1:round:bj-gap-2',
                    result: {
                        kind: 'committed',
                        milestone: 'settled-result',
                        sequence: 1,
                        revision: 2,
                        value: {
                            operationId: 'bj-gap-2',
                            roundId: 'e1:round:bj-gap-2',
                            exitKind: 'win',
                            stake: 5,
                            payout: 10,
                            profit: 5,
                            balanceAfter: 1005,
                        },
                    },
                },
            ],
            rounds: [{ id: 'e1:round:bj-gap-2', status: 'win', exitKind: 'win', revision: 2 }],
            finals: [{ id: 'e1:round:bj-gap-2:win', roundId: 'e1:round:bj-gap-2', exitKind: 'win' }],
        })
        expect(view.reconciliation.coverage).toBe('partial')
        expect(view.reconciliation.status).not.toBe('balanced')
        expect(view.math).toBeNull()
    })

    it('degrades an unreadable authority snapshot to corrupt coverage with a COVERAGE_GAP incident and no invented totals', () => {
        const view = adaptAuthoritySnapshotToObservatory(
            {
                hasDatabase: true,
                storageError: 'Unable to read authority database',
                meta: null,
                wallet: null,
                operations: [],
                rounds: [],
                finals: [],
            },
            { balanceCredits: 1000 },
        )
        expect(view.mode).toBe('authority-live')
        expect(view.hasDatabase).toBe(true)
        expect(view.storageError).toBe('Unable to read authority database')
        expect(view.authorityRoundCount).toBe(0)
        expect(view.explorer.rounds).toEqual([])
        expect(view.reconciliation.coverage).toBe('corrupt')
        expect(view.reconciliation.status).toBe('incomplete')
        expect(view.reconciliation.residualCents).toBeNull()
        expect(view.dashboard.overview.cards.accepted.value).toBeNull()
        expect(view.dashboard.overview.cards.settled.value).toBeNull()
        expect(view.dashboard.overview.cards.net.value).toBeNull()
        expect(view.math).toBeNull()
        expect(view.coverageNotice).toContain('Unable to read authority database')
        const gap = view.incidents.find((inc) => inc.code === 'COVERAGE_GAP')
        // Reconciliation-derived gaps are confirmed observations; only fault signals are attempts.
        expect(gap).toMatchObject({ severity: 'warning', certainty: 'confirmed', state: 'active' })
    })

    it('treats a malformed authority operation row as corrupt rather than dropping it silently', () => {
        const view = adaptAuthoritySnapshotToObservatory({
            hasDatabase: true,
            storageError: null,
            meta: { id: 'current', epoch: 'e1', nextSequence: 1, writerSessionId: 'bj-malformed' },
            wallet: { id: 'current', balance: 1000, revision: 0 },
            operations: [
                {
                    id: 'e1\u0000bj-bad-1',
                    sequence: 0,
                    revision: 1,
                    result: { kind: 'committed', milestone: 'settled-result', value: null },
                },
            ],
            rounds: [],
            finals: [],
        })
        expect(view.authorityRoundCount).toBe(0)
        expect(view.explorer.rounds).toEqual([])
        expect(view.reconciliation.coverage).toBe('corrupt')
        expect(view.reconciliation.status).toBe('incomplete')
        expect(view.math).toBeNull()
        expect(view.incidents.some((inc) => inc.code === 'COVERAGE_GAP')).toBe(true)
    })
})
