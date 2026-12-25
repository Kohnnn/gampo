import { describe, expect, it } from 'vitest'
import {
    BLACKJACK_SHOE_ACTION_RESERVE,
    MAX_SAFE_BLACKJACK_WAGER,
    canDoubleHand,
    canSplitHand,
    hasSufficientShoeForAction,
    isSafeBlackjackWager,
    makeBlackjackHand,
    settleBlackjackHands,
    splitBlackjackHand,
} from './blackjackRules'

const c = (rank, suit = 'S') => ({ rank, suit })

describe('blackjack split rules', () => {
    it('allows equal-value two-card splits up to four hands', () => {
        const hand = makeBlackjackHand({ cards: [c('10'), c('K')], wager: 5, id: 'h' })

        expect(canSplitHand(hand, [hand])).toBe(true)
        expect(canSplitHand(hand, [hand, hand, hand, hand])).toBe(false)
    })

    it('auto-stands split aces and blocks double after split aces', () => {
        const hand = makeBlackjackHand({ cards: [c('A'), c('A', 'H')], wager: 5, id: 'aces' })
        const split = splitBlackjackHand(hand, c('9'), c('K'))

        expect(split).toHaveLength(2)
        expect(split.every(h => h.isSplitAces && h.status === 'standing')).toBe(true)
        expect(split.every(h => canDoubleHand(h) === false)).toBe(true)
    })

    it('allows double after split except split aces', () => {
        const hand = makeBlackjackHand({ cards: [c('8'), c('8', 'H')], wager: 5, id: 'eights' })
        const split = splitBlackjackHand(hand, c('3'), c('2'))

        expect(split.every(h => h.fromSplit)).toBe(true)
        expect(split.every(h => canDoubleHand(h))).toBe(true)
    })

    it('pays original natural blackjack 3:2 but split 21 only 1:1', () => {
        const original = makeBlackjackHand({ cards: [c('A'), c('K')], wager: 10, id: 'natural' })
        const splitTwentyOne = makeBlackjackHand({ cards: [c('A'), c('K')], wager: 10, id: 'split', fromSplit: true, status: 'standing' })
        const dealer = [c('9'), c('7')]

        const naturalResult = settleBlackjackHands([original], dealer)
        const splitResult = settleBlackjackHands([splitTwentyOne], dealer)

        expect(naturalResult.hands[0].result.multiplier).toBe(2.5)
        expect(naturalResult.profit).toBe(15)
        expect(naturalResult.arithmeticOverflow).toBe(false)
        expect(splitResult.hands[0].result.multiplier).toBe(2)
        expect(splitResult.profit).toBe(10)
        expect(splitResult.arithmeticOverflow).toBe(false)
    })
})

describe('blackjack #51 safety helpers and overflow guards', () => {
    it('enforces safe finite wager boundaries', () => {
        expect(isSafeBlackjackWager(0.01)).toBe(true)
        expect(isSafeBlackjackWager(5.004)).toBe(true)
        expect(isSafeBlackjackWager(MAX_SAFE_BLACKJACK_WAGER)).toBe(true)
        expect(isSafeBlackjackWager(0)).toBe(false)
        expect(isSafeBlackjackWager(-5)).toBe(false)
        expect(isSafeBlackjackWager(NaN)).toBe(false)
        expect(isSafeBlackjackWager(Infinity)).toBe(false)
        expect(isSafeBlackjackWager(1e307)).toBe(false)
        expect(isSafeBlackjackWager(MAX_SAFE_BLACKJACK_WAGER + 1)).toBe(false)
    })

    it('checks exact-count vs one-short shoe reserves across Deal/Stand/Hit/Double/Split', () => {
        expect(BLACKJACK_SHOE_ACTION_RESERVE).toEqual({ deal: 19, stand: 15, hit: 16, double: 16, split: 17 })
        for (const [action, minCards] of Object.entries(BLACKJACK_SHOE_ACTION_RESERVE)) {
            expect(hasSufficientShoeForAction(minCards, action), `${action} exact`).toBe(true)
            expect(hasSufficientShoeForAction(minCards - 1, action), `${action} one-short`).toBe(false)
        }
    })

    it('flags arithmeticOverflow on detached 1e307 settlement without returning Infinity or false push 0', () => {
        const overflowHand = makeBlackjackHand({ cards: [c('A'), c('K')], wager: 1e307, id: 'overflow' })
        const result = settleBlackjackHands([overflowHand], [c('9'), c('7')], 0)

        expect(result.arithmeticOverflow).toBe(true)
        expect(result.totalReturn).toBeNull()
        expect(result.profit).toBeNull()
        expect(result.insuranceReturn).toBeNull()
        expect(result.hands[0].result.returnAmount).toBeNull()
        expect(result.hands[0].result.profit).toBeNull()
    })
})
