import { filterCasesByCategory } from './caseEconomy'

/** @typedef {{id: string, name: string, image?: string, rarity?: string, color?: string, valueGc?: number, multiplier?: number}} CatalogItem */
/**
 * @typedef {object} CatalogCase
 * @property {string} id
 * @property {string} name
 * @property {string} [type]
 * @property {string} [image]
 * @property {number} openPriceGc
 * @property {number} [evGc]
 * @property {{label: string}} [volatility]
 * @property {readonly CatalogItem[]} items
 * @property {readonly CatalogItem[]} [rarePreview]
 */

const REEL_PREVIEW_ROWS = 5
const REEL_PREVIEW_TILES = 18

/**
 * Searches the category's ranked list; search does not change that ranking.
 * @param {CatalogCase[]} cases
 * @param {string} category
 * @param {string} search
 * @returns {CatalogCase[]}
 */
export function filterCasesForBrowser(cases, category, search) {
    const list = filterCasesByCategory(cases, category)
    const q = search.trim().toLowerCase()
    return q ? list.filter(c => c.name.toLowerCase().includes(q)) : list
}

/** @param {CatalogCase | undefined} caseData */
export function getCaseReelPreview(caseData) {
    const mixed = caseData?.items
    if (!mixed?.length) return []
    const premium = mixed.slice().sort((a, b) => (b.valueGc || b.multiplier || 0) - (a.valueGc || a.multiplier || 0))
    return Array.from({ length: REEL_PREVIEW_ROWS }, (_, rowIndex) => (
        Array.from({ length: REEL_PREVIEW_TILES }, (_, tileIndex) => {
            const source = tileIndex % 5 === 0 ? premium : mixed
            return source[(tileIndex * 3 + rowIndex * 5) % source.length]
        })
    ))
}
