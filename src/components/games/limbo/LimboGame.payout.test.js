import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { round2 } from '../../../utils/simulationMath'

const source = readFileSync(new URL('./LimboGame.jsx', import.meta.url), 'utf8')

// Mirror of the component's settle math.
function settle({ won, target, betAmount }) {
    const returnAmount = won ? round2(betAmount * target) : 0
    const profit = round2(returnAmount - betAmount)
    return { returnAmount, profit }
}

const MULTIPLIERS = [1.1,1.5,2.2,3.3,4.7,9.9,24.6]
const STAKES = [1, 2, 3, 5, 7, 10, 25, 100, 137]
const TWO_DP = /^-?\d+(\.\d{1,2})?$/

describe('limbo payout rounding', () => {
    it('books a 2dp-clean profit and return for every stake and multiplier', () => {
        for (const m of MULTIPLIERS) {
            for (const stake of STAKES) {
                const { returnAmount, profit } = settle({ won: m > 0, target: m, betAmount: stake })
                expect(String(profit)).toMatch(TWO_DP)
                expect(String(returnAmount)).toMatch(TWO_DP)
            }
        }
    })

    it('would drift without the rounding', () => {
        // Fails if the rounding ever becomes a no-op: at least one real
        // multiplier must produce a raw value that is not already 2dp.
        const drifted = MULTIPLIERS.some(m => STAKES.some(stake => !TWO_DP.test(String(stake * m - stake))))
        expect(drifted).toBe(true)
    })

    it('loses exactly the stake on a losing round', () => {
        for (const stake of STAKES) {
            const m = 0
            const { returnAmount, profit } = settle({ won: m > 0, target: m, betAmount: stake })
            expect(returnAmount).toBe(0)
            expect(profit).toBe(-stake)
        }
    })

    it('keeps the credited return and the booked profit consistent', () => {
        for (const m of MULTIPLIERS) {
            for (const stake of STAKES) {
                const { returnAmount, profit } = settle({ won: m > 0, target: m, betAmount: stake })
                expect(round2(returnAmount - stake)).toBe(profit)
            }
        }
    })
})

describe('limbo is pinned to the component', () => {
    it('rounds the return and the profit', () => {
        expect(source).toContain("const returnAmount = won ? round2(betAmount * target) : 0")
        expect(source).toContain("const profit = round2(returnAmount - betAmount)")
    })

    it('imports round2 from the shared money helpers', () => {
        expect(source).toMatch(/import \{[^}]*\bround2\b[^}]*\} from '(\.\.\/)+utils\/simulationMath'/)
    })

    it('routes its timers through the cancellable scheduler', () => {
        expect(source).not.toMatch(/(?<![.\w])setTimeout\(/)
        expect(source).toContain("import { useCancellableTimeouts } from '../../../utils/scheduling'")
        expect(source).toContain('const { schedule } = useCancellableTimeouts()')
    })
})

describe('limbo component parses and uses true Pareto distribution', () => {
    // The tests above read the component as text, so a syntax error would not
    // fail them. Importing makes a broken component fail here rather than only
    // in `npm run build`.
    it('imports without a syntax or module-resolution error and rolls true Pareto multipliers', async () => {
        const mod = await import('./LimboGame.jsx')
        expect(typeof mod.default).toBe('function')
        expect(typeof mod.rollLimboMultiplier).toBe('function')
        // Median roll (r = 0.5) must be 1.98x regardless of target (no linear near-miss bias).
        expect(mod.rollLimboMultiplier(0)).toBe(1)
        expect(mod.rollLimboMultiplier(0.5)).toBe(1.98)
        expect(mod.rollLimboMultiplier(0.505)).toBe(2)
        expect(mod.rollLimboMultiplier(0.99)).toBe(99)
        // Monotonic in r across [0, 1).
        expect(mod.rollLimboMultiplier(0.75)).toBeGreaterThan(mod.rollLimboMultiplier(0.5))
    })
})
