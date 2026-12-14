import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CaseDropOdds } from './CaseCatalogView'
import { caseDropOdds } from './caseEconomy'

describe('CaseDropOdds', () => {
    it('reports the picker odds, not the visually clamped bar width', () => {
        const caseData = {
            name: 'Test case',
            items: [
                ...Array.from({ length: 12 }, () => ({ rarity: 'Mil-Spec Grade', color: '#336699' })),
                { isRare: true },
            ],
        }
        const rows = caseDropOdds(caseData)
        const html = renderToStaticMarkup(<CaseDropOdds caseName={caseData.name} rows={rows} />)
        expect(html).toContain('aria-label="Test case drop odds by rarity"')
        expect(html).toContain('chance per opened drop')
        expect(html).toContain('Rare special')
        expect(html).toMatch(/aria-hidden="true"><b style="width:2%"><\/b><\/span><strong class="cases-drop-odds-pct">0\.042%<\/strong>/)
        expect(html).toContain('99.96%')
    })

    it('omits the panel when the case has no drop odds', () => {
        expect(renderToStaticMarkup(<CaseDropOdds caseName="No drops" rows={[]} />)).toBe('')
    })
})
