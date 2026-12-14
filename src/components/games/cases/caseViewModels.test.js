import { describe, expect, it } from 'vitest'
import { filterCasesForBrowser, getCaseReelPreview } from './caseCatalogViewModel'
import { getInventoryFilterRows, getInventoryPage, selectInventoryDrops } from './caseCollectionViewModel'

const makeCase = (id, name, openPriceGc) => ({ id, name, openPriceGc, items: [] })

describe('case browser presentation', () => {
    it('filters the ranked category by name without searching outside its roster', () => {
        const cases = [
            makeCase('plain', 'Plain Case', 10),
            makeCase('bright', 'Summer Bright', 7),
            makeCase('night', 'Summer Night', 9),
            ...Array.from({ length: 16 }, (_, i) => makeCase(`filler-${i}`, `Case ${i}`, 3)),
            makeCase('last', 'Summer Reserve', 1),
        ]
        const found = filterCasesForBrowser(cases, 'highValue', ' SUMMER ')
        expect(found.map(caseData => caseData.id)).toEqual(['night', 'bright'])
    })

    it('alternates deterministic premium picks with manifest-order items without reordering the manifest', () => {
        const items = Object.freeze([
            { id: 'common', name: 'Common', valueGc: 1 },
            { id: 'best', name: 'Best', valueGc: 5 },
            { id: 'legacy', name: 'Legacy', multiplier: 4 },
            { id: 'middle', name: 'Middle', valueGc: 3 },
        ])
        const rows = getCaseReelPreview({ ...makeCase('case', 'Case', 1), items })
        expect(rows.map(row => row.length)).toEqual([18, 18, 18, 18, 18])
        expect(rows[0].slice(0, 6).map(item => item.id)).toEqual(['best', 'middle', 'legacy', 'best', 'common', 'common'])
        expect(rows[1].slice(0, 2).map(item => item.id)).toEqual(['legacy', 'common'])
        expect(items.map(item => item.id)).toEqual(['common', 'best', 'legacy', 'middle'])
    })
})

const filters = { search: '', rarity: 'all', wear: 'all', favoritesOnly: false, showArchived: false, sort: 'latest' }
const makeDrop = (dropId, fields = {}) => ({ dropId, name: `Skin ${dropId}`, ...fields })
const dropIds = drops => drops.map(drop => drop.dropId)

describe('case inventory presentation', () => {
    it('filters archive and favorites jointly and sorts matches without mutating the inventory', () => {
        const drops = Object.freeze([
            makeDrop('older', { caseName: 'Recoil Case', rarity: 'Covert', wearShort: 'FN', favorite: true, profitGc: 4, ts: 1 }),
            makeDrop('newer', { caseName: 'Recoil Case', rarity: 'Covert', wearShort: 'FN', favorite: true, profitGc: 9, ts: 2 }),
            makeDrop('archived', { caseName: 'Recoil Case', rarity: 'Covert', wearShort: 'FN', favorite: true, archived: true, profitGc: 15 }),
            makeDrop('not-favorite', { caseName: 'Recoil Case', rarity: 'Covert', wearShort: 'FN', profitGc: 12 }),
            makeDrop('not-wear', { caseName: 'Recoil Case', rarity: 'Covert', wearShort: 'MW', favorite: true }),
            makeDrop('not-rarity', { caseName: 'Recoil Case', rarity: 'Classified', wearShort: 'FN', favorite: true }),
            makeDrop('not-search', { caseName: 'Clutch Case', rarity: 'Covert', wearShort: 'FN', favorite: true }),
        ])
        const criteria = { ...filters, search: ' RECOIL ', rarity: 'Covert', wear: 'FN', favoritesOnly: true, sort: 'profit' }
        expect(dropIds(selectInventoryDrops(drops, criteria))).toEqual(['newer', 'older'])
        expect(dropIds(selectInventoryDrops(drops, { ...criteria, showArchived: true }))).toEqual(['archived'])
        expect(drops[0].dropId).toBe('older')

        const rows = getInventoryFilterRows(drops)
        expect(rows.inventoryRarityRows.find(row => row.value === 'Covert').count).toBe(5)
        expect(rows.inventoryWearRows.find(row => row.label === 'FN').count).toBe(5)
    })

    it('paginates the filtered sort, clamping when the last page disappears', () => {
        const drops = Array.from({ length: 49 }, (_, i) => makeDrop(String(i), { ts: i }))
        const latest = selectInventoryDrops(drops, filters)
        const last = getInventoryPage(latest, 2)
        expect(last.safeInventoryPage).toBe(2)
        expect(dropIds(last.pagedInventoryDrops)).toEqual(['0'])

        const remaining = getInventoryPage(latest.slice(0, 48), 2)
        expect(remaining.safeInventoryPage).toBe(1)
        expect(remaining.pagedInventoryDrops[0].dropId).toBe('48')
        expect(remaining.pagedInventoryDrops.at(-1).dropId).toBe('1')
    })
})
