import { describe, expect, it } from 'vitest'
import { buildSlotContractView, getCascadeReplaySubtotal, getVisibleFeatureEvents } from './slotFeaturePresentation'
import { getSlotTemplate } from './slotFactory'
import { getSlotRtpDisclosure } from './slotWinPresentation'

const contractFor = (id, fun = false) => {
    const config = getSlotTemplate(id)
    return buildSlotContractView(config, getSlotRtpDisclosure(config, fun))
}

describe('slot feature presentation', () => {
    it('teaches cluster wins and free spins with the engine cap, even with Fun on', () => {
        const serious = contractFor('gummy-drops')
        const fun = contractFor('gummy-drops', true)
        expect(serious.steps).toContain('Win by landing groups of 8+ matching symbols touching anywhere on the grid — no paylines.')
        expect(serious.steps).toContain('Land 5+ scatter symbols to trigger 12 free spins.')
        expect(serious.steps.at(-1)).toContain('below the stake')
        expect(fun.steps.at(-1)).toContain('below the stake')
        expect(serious.maxWin).toBe(`${(2000).toLocaleString()}×`)
        expect(fun.maxWin).toBe(serious.maxWin)
    })

    it('warns that a Fun mode nominal return above the stake does not guarantee profit', () => {
        expect(contractFor('bars', true).steps.at(-1)).toContain('does not guarantee a profit')
    })

    it('distinguishes an uncapped estimate from an exact advertised win cap', () => {
        expect(contractFor('vault-rush').maxWin).toMatch(/^~\d+×$/)
    })

    it('reserves Wanted mystery for its header without taking one of three visible callouts', () => {
        const events = ['cascade', 'mystery', 'wilds', 'free-spins', 'jackpot'].map(type => ({ type }))
        expect(getVisibleFeatureEvents('wanted-revelation', events, false).map(event => event.type)).toEqual(['cascade', 'wilds', 'free-spins'])
        expect(getVisibleFeatureEvents('mummy-cascade', events, false).map(event => event.type)).toEqual(['cascade', 'mystery', 'wilds'])
        expect(getVisibleFeatureEvents('wanted-revelation', events, true)).toEqual([])
    })

    it('only includes raw tumble payouts from revealed frames', () => {
        const frames = [{ stepPayout: 0.25 }, { stepPayout: Infinity }, { stepPayout: 1.5 }, { stepPayout: 4 }]
        expect(getCascadeReplaySubtotal(frames, -1)).toBe(0)
        expect(getCascadeReplaySubtotal(frames, 0)).toBe(0.25)
        expect(getCascadeReplaySubtotal(frames, 2)).toBe(1.75)
        expect(getCascadeReplaySubtotal(frames, 7)).toBe(5.75)
    })
})
