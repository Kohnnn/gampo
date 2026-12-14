import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import CaseFairnessPanel from './CaseFairnessPanel'
import { getProvablyFair, getRecentRolls } from '../../../utils/fairRng'

vi.mock('../../../utils/fairRng', async original => ({
    ...await original(),
    getProvablyFair: vi.fn(),
    getRecentRolls: vi.fn(),
}))

describe('CaseFairnessPanel', () => {
    it('masks the seed and discloses only the six newest case rolls as a deterministic ledger', () => {
        const serverSeed = 'abcdef1234567890'
        vi.mocked(getProvablyFair).mockReturnValue({ serverSeed, clientSeed: 'example-client', nonce: 10 })
        vi.mocked(getRecentRolls).mockReturnValue([
            { id: 'slots', gameId: 'slots', nonce: 9, roll: 0.998 },
            ...Array.from({ length: 7 }, (_, i) => ({ id: `case-${i}`, gameId: `cases:${i}`, nonce: 8 - i, roll: 0.1234567 })),
        ])
        const html = renderToStaticMarkup(<CaseFairnessPanel refreshKey={0} />)
        expect(html).toContain('abcdef...7890')
        expect(html).not.toContain(serverSeed)
        expect(html).toContain('Current nonce</dt><dd>10</dd>')
        expect(html).toContain('does not perform cryptographic SHA-256 verification')
        expect([...html.matchAll(/<li><b>#(\d+)<\/b>/g)].map(row => Number(row[1]))).toEqual([8, 7, 6, 5, 4, 3])
        expect(html).toContain('<code>0.123457</code>')
    })
})
