import { describe, expect, it } from 'vitest'
import {
    BLACKJACK_LIFECYCLE_PHASES,
    BLACKJACK_PHASE_ACTION_TABLE,
    BLACKJACK_PREDEAL_CUT_CARD_MIN,
    BLACKJACK_SHOE_ACTION_RESERVE,
    MAX_SAFE_BLACKJACK_WAGER,
    canDealFromRemainingShoe,
    canDoubleHand,
    canSplitHand,
    getPredealCutCardThreshold,
    hasSufficientShoeForAction,
    isBlackjackActionLegal,
    isSafeBlackjackCreditMutation,
    isSafeBlackjackCreditReturn,
    isSafeBlackjackWager,
    makeBlackjackHand,
    makeBlackjackObligationId,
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
    it('enforces safe finite wager boundaries including sub-cent underflow rejection', () => {
        expect(isSafeBlackjackWager(0.01)).toBe(true)
        expect(isSafeBlackjackWager(0.005)).toBe(true) // half-stake insurance on min 0.01 wager
        expect(isSafeBlackjackWager(5.004)).toBe(true)
        expect(isSafeBlackjackWager(MAX_SAFE_BLACKJACK_WAGER)).toBe(true)
        expect(isSafeBlackjackWager(0.001)).toBe(false) // rounds to 0 cents -> reject pre-debit
        expect(isSafeBlackjackWager(0)).toBe(false)
        expect(isSafeBlackjackWager(-5)).toBe(false)
        expect(isSafeBlackjackWager(NaN)).toBe(false)
        expect(isSafeBlackjackWager(Infinity)).toBe(false)
        expect(isSafeBlackjackWager(1e307)).toBe(false)
        expect(isSafeBlackjackWager(MAX_SAFE_BLACKJACK_WAGER + 1)).toBe(false)
    })

    it('enforces safe credit mutation and return headroom boundaries before debit/credit', () => {
        expect(isSafeBlackjackCreditMutation(1000, 5.004, 12.51)).toBe(true)
        expect(isSafeBlackjackCreditMutation(1000, 0.01, 0.025)).toBe(true)
        expect(isSafeBlackjackCreditMutation(1000, 1001, 2502.5)).toBe(false)
        expect(isSafeBlackjackCreditMutation(1e308, 10, 25)).toBe(false)
        expect(isSafeBlackjackCreditMutation(90_071_992_547_409.9, 10, 25)).toBe(false)
        expect(isSafeBlackjackCreditReturn(1000, 2500)).toBe(true)
        expect(isSafeBlackjackCreditReturn(1e308, 25)).toBe(false)
        expect(isSafeBlackjackCreditReturn(90_071_992_547_409.9, 10)).toBe(false)
    })

    it('locks deterministic phase-action table and stable obligation IDs', () => {
        expect(BLACKJACK_LIFECYCLE_PHASES).toEqual(['idle', 'playing', 'resolving', 'blocked'])
        expect(BLACKJACK_PHASE_ACTION_TABLE.idle).toEqual(['deal'])
        expect(BLACKJACK_PHASE_ACTION_TABLE.resolving).toEqual(['settle'])
        expect(BLACKJACK_PHASE_ACTION_TABLE.blocked).toEqual(['void-refund'])

        expect(isBlackjackActionLegal('idle', 'deal')).toBe(true)
        expect(isBlackjackActionLegal('idle', 'hit')).toBe(false)
        expect(isBlackjackActionLegal('playing', 'hit')).toBe(true)
        expect(isBlackjackActionLegal('playing', 'insurance-accept')).toBe(true)
        expect(isBlackjackActionLegal('playing', 'insurance-decline')).toBe(true)
        expect(isBlackjackActionLegal('playing', 'deal')).toBe(false)
        expect(isBlackjackActionLegal('playing', 'void-refund')).toBe(false)

        for (const competing of ['deal', 'hit', 'stand', 'double', 'split', 'surrender', 'insurance-accept', 'insurance-decline', 'void-refund']) {
            expect(isBlackjackActionLegal('resolving', competing), `resolving must reject ${competing}`).toBe(false)
        }
        expect(isBlackjackActionLegal('resolving', 'settle')).toBe(true)

        for (const nonRecovery of ['deal', 'hit', 'stand', 'double', 'split', 'surrender', 'insurance-accept', 'insurance-decline', 'settle']) {
            expect(isBlackjackActionLegal('blocked', nonRecovery), `blocked must reject ${nonRecovery}`).toBe(false)
        }
        expect(isBlackjackActionLegal('blocked', 'void-refund')).toBe(true)

        expect(makeBlackjackObligationId('bj-1', 'deal')).toBe('bj-1:deal')
        expect(makeBlackjackObligationId('bj-1', 'insurance-accept')).toBe('bj-1:insurance')
        expect(makeBlackjackObligationId('bj-1', 'double', 'h1')).toBe('bj-1:double:h1')
        expect(makeBlackjackObligationId('bj-1', 'split', 'h1')).toBe('bj-1:split:h1')
        expect(makeBlackjackObligationId('bj-1', 'settle')).toBe('bj-1:settle')
        expect(makeBlackjackObligationId('bj-1', 'void-refund')).toBe('bj-1:void-refund')
        expect(makeBlackjackObligationId('bj-1', 'double')).toBeNull()
        expect(makeBlackjackObligationId('', 'deal')).toBeNull()
    })

    it('checks exact-count vs one-short shoe reserves and pre-deal cut-card thresholds', () => {
        expect(BLACKJACK_PREDEAL_CUT_CARD_MIN).toBe(19)
        expect(getPredealCutCardThreshold(1)).toBe(19)
        expect(getPredealCutCardThreshold(2)).toBe(26)
        expect(getPredealCutCardThreshold(4)).toBe(52)
        expect(getPredealCutCardThreshold(6)).toBe(78)
        expect(getPredealCutCardThreshold(8)).toBe(104)
        expect(canDealFromRemainingShoe(19, 1)).toBe(true)
        expect(canDealFromRemainingShoe(18, 1)).toBe(false)
        expect(canDealFromRemainingShoe(52, 4)).toBe(true)
        expect(canDealFromRemainingShoe(51, 4)).toBe(false)

        expect(BLACKJACK_SHOE_ACTION_RESERVE).toEqual({ deal: 19, stand: 15, hit: 16, double: 16, split: 17 })
        for (const [action, minCards] of Object.entries(BLACKJACK_SHOE_ACTION_RESERVE)) {
            expect(hasSufficientShoeForAction(minCards, action), `${action} exact`).toBe(true)
            expect(hasSufficientShoeForAction(minCards - 1, action), `${action} one-short`).toBe(false)
        }
    })

    it('handles fractional GC split/double/insurance aggregates, surrender no-false-push, and zero normalization', () => {
        const hands = Array.from({ length: 4 }, (_, i) =>
            makeBlackjackHand({ cards: [c('10'), c('10')], wager: 10.008, doubled: true, fromSplit: true, status: 'standing', id: `h-${i}` })
        )
        const splitDouble = settleBlackjackHands(hands, [c('9'), c('9')], 2.502)
        expect(splitDouble.arithmeticOverflow).toBe(false)
        expect(splitDouble.totalReturn).toBe(80.08)
        expect(splitDouble.profit).toBe(37.55)

        const surrenderMin = settleBlackjackHands(
            [makeBlackjackHand({ cards: [c('10'), c('6')], wager: 0.01, surrendered: true, status: 'surrendered', id: 'surr' })],
            [c('10'), c('7')],
            0,
        )
        expect(surrenderMin.hands[0].result.label).toBe('Surrender')
        expect(surrenderMin.totalReturn).toBe(0.01)
        expect(Object.is(surrenderMin.profit, -0)).toBe(false)
        expect(surrenderMin.profit).toBe(0)

        const subCent = settleBlackjackHands(
            [makeBlackjackHand({ cards: [c('A'), c('K')], wager: 0.001, id: 'sub' })],
            [c('9'), c('7')],
            0,
        )
        expect(Object.is(subCent.totalReturn, -0)).toBe(false)
        expect(Object.is(subCent.profit, -0)).toBe(false)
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
