import { describe, expect, it } from 'vitest'
import { resolveHoldAndSpin } from './slotHoldAndSpin.js'
import { applyDuelMultipliers, expandDuelColumns, resolveDuelReels } from './slotDuelReels.js'
import { BONUS_PICKER_CHOICES, createBonusPicker, resolveBonusChoice } from './slotBonusPicker.js'
import { getSlotTemplate, resolveSlotSpin } from './slotFactory.js'

describe('hold and spin mechanic', () => {
    it('stays deterministic with an injected roll stream', () => {
        const cells = Array.from({ length: 6 }, (_, index) => ({ id: 'coin', value: index + 1 }))
        const rng = () => 0
        const first = resolveHoldAndSpin({ cells, rng })
        const second = resolveHoldAndSpin({ cells, rng })
        expect(first).toEqual(second)
        expect(first.triggered).toBe(true)
        expect(first.initialRespins).toBe(3)
        expect(first.frames[0]).toHaveProperty('newLocks')
        expect(first.frames[0]).toHaveProperty('runningTotal')
        expect(first.frames[0]).toHaveProperty('respinCounter')
        expect(first.timeline).toBe(first.frames)
    })

    it('applies collector values to the initial locked board', () => {
        const result = resolveHoldAndSpin({
            triggered: true,
            boardSize: 6,
            lockedCells: [
                { index: 0, kind: 'coin', value: 2 },
                { index: 1, kind: 'coin', value: 3 },
                { index: 2, kind: 'collector', value: 0 },
                { index: 3, kind: 'coin', value: 4 },
                { index: 4, kind: 'coin', value: 5 },
                { index: 5, kind: 'coin', value: 6 },
            ],
            rng: () => 0.99,
        })
        expect(result.frames[0].lockedCells.find(cell => cell.kind === 'collector').value).toBe(20)
    })

    it('supports a meter trigger without visible trigger symbols', () => {
        const result = resolveHoldAndSpin({ meterFilled: true, rng: () => 0.99, boardSize: 4 })
        expect(result.triggered).toBe(true)
        expect(result.frames.length).toBeGreaterThan(0)
        expect(result.jackpotTier).toBeNull()
    })
})

describe('duel reels mechanic', () => {
    it('finds VS columns and resolves two deterministic multipliers', () => {
        const cells = [{ id: 'vs' }, { id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'vs' }, { id: 'd' }]
        const duels = resolveDuelReels({ cells, rows: 2, cols: 3, rng: () => 0 })
        expect(duels).toEqual([
            { col: 0, leftMult: 2, rightMult: 2, winnerMult: 2, appliedLineCount: 0 },
            { col: 1, leftMult: 2, rightMult: 2, winnerMult: 2, appliedLineCount: 0 },
        ])
        expect(expandDuelColumns(cells, duels, 2, 3).every((cell, index) => index % 3 !== 0 || cell.type === 'wild')).toBe(true)
        expect(applyDuelMultipliers([{ multiplier: 1 }], duels)[0].multiplier).toBe(4)
    })
})

describe('bonus picker mechanic', () => {
    it('exposes three RTP-parity choices and resolves a requested choice', () => {
        const picker = createBonusPicker()
        expect(picker.choices).toHaveLength(3)
        expect(picker.choices.every(choice => choice.rtpParity)).toBe(true)
        expect(resolveBonusChoice('balanced').spins).toBe(8)
        expect(BONUS_PICKER_CHOICES.map(choice => choice.id)).toEqual(['steady', 'balanced', 'extreme'])
        expect(resolveBonusChoice('high-spins').id).toBe('steady')
        expect(resolveBonusChoice('high-multiplier').id).toBe('extreme')
    })

    it('falls back to the first choice for an unknown id', () => {
        expect(resolveBonusChoice('missing').id).toBe('steady')
    })

    it('threads a selected choice into active free-spin shape deterministically', () => {
        const result = resolveSlotSpin(getSlotTemplate('vault-rush'), {
            bonusChoiceId: 'balanced',
            freeSpin: true,
            rng: () => 0,
        })
        const event = result.featureEvents.find(item => item.type === 'bonus-picker')
        expect(event).toMatchObject({
            label: 'Balanced bonus',
            bonusChoice: expect.objectContaining({ id: 'balanced', wildMultiplier: 3, stickyWilds: 3 }),
        })
        expect(event.stickyWilds).toHaveLength(3)
    })
})
