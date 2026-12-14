import { describe, expect, it } from 'vitest'
import { adaptLegacyHistoryToObservatory, buildBlackjackReferenceSample } from './index.js'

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
})
