/**
 * Local drop rows are also read from saved inventories, which may lack newer display fields.
 * @typedef {object} InventoryDrop
 * @property {string} dropId
 * @property {string} [key]
 * @property {string} [name]
 * @property {string} [caseName]
 * @property {string} [image]
 * @property {string} [color]
 * @property {string} [rarity]
 * @property {string} [wear]
 * @property {string} [wearShort]
 * @property {number} [float]
 * @property {number} [multiplier]
 * @property {number} [valueGc]
 * @property {number} [profitGc]
 * @property {number} [ts]
 * @property {boolean} [statTrak]
 * @property {boolean} [souvenir]
 * @property {boolean} [favorite]
 * @property {boolean} [archived]
 */

/** @typedef {{id: string, name: string, image?: string, rarity?: {name?: string, color?: string}}} CatalogSkin */
/** @typedef {{search: string, rarity: string, wear: string, favoritesOnly: boolean, showArchived: boolean, sort: string}} InventoryFilters */

export const RARE_TIERS = new Set(['Restricted', 'Classified', 'Covert', 'Remarkable', 'Exotic', 'Extraordinary', 'Contraband', '★'])
export const RARITY_FILTERS = [
    { value: 'all', label: 'All', selectLabel: 'All rarities' },
    { value: 'Mil-Spec Grade', label: 'Mil-Spec', selectLabel: 'Mil-Spec' },
    { value: 'Restricted', label: 'Restricted', selectLabel: 'Restricted' },
    { value: 'Classified', label: 'Classified', selectLabel: 'Classified' },
    { value: 'Covert', label: 'Covert', selectLabel: 'Covert' },
    { value: 'Extraordinary', label: 'Extraordinary', selectLabel: 'Extraordinary' },
    { value: 'Contraband', label: 'Contraband', selectLabel: 'Contraband' },
]

const WEAR_LABELS = ['FN', 'MW', 'FT', 'WW', 'BS']
const INVENTORY_PAGE_SIZE = 48
const MAX_LOCKED_SKINS = 48

/** @param {number} [ts] */
export function formatRelative(ts) {
    if (!ts) return ''
    const diff = Date.now() - ts
    if (diff < 60_000) return 'just now'
    if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m`
    if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h`
    return `${Math.round(diff / 86_400_000)}d`
}

/** @param {InventoryDrop} drop @param {string} query */
function matchesNameOrCase(drop, query) {
    return !query || (drop.name || '').toLowerCase().includes(query) || (drop.caseName || '').toLowerCase().includes(query)
}

/**
 * History has its own search and rarity settings; it includes archived drops.
 * @param {readonly InventoryDrop[]} drops
 * @param {string} search
 * @param {string} rarity
 */
export function filterHistoryDrops(drops, search, rarity) {
    const q = search.trim().toLowerCase()
    return drops.filter(drop => (rarity === 'all' || drop.rarity === rarity) && matchesNameOrCase(drop, q))
}

/** @param {readonly InventoryDrop[]} drops @param {InventoryFilters} filters */
export function selectInventoryDrops(drops, { search, rarity, wear, favoritesOnly, showArchived, sort }) {
    const q = search.trim().toLowerCase()
    const list = drops.filter(drop => {
        if (showArchived ? !drop.archived : drop.archived) return false
        if (favoritesOnly && !drop.favorite) return false
        if (rarity !== 'all' && drop.rarity !== rarity) return false
        if (wear !== 'all' && drop.wearShort !== wear) return false
        return matchesNameOrCase(drop, q)
    })
    switch (sort) {
        case 'value': return list.sort((a, b) => (Number(b.valueGc) || 0) - (Number(a.valueGc) || 0))
        case 'profit': return list.sort((a, b) => (Number(b.profitGc) || 0) - (Number(a.profitGc) || 0))
        case 'float': return list.sort((a, b) => (Number(a.float) || 0) - (Number(b.float) || 0))
        case 'name': return list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
        case 'case': return list.sort((a, b) => (a.caseName || '').localeCompare(b.caseName || ''))
        case 'latest':
        default: return list.sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
    }
}

/** @param {readonly InventoryDrop[]} drops @param {number} page */
export function getInventoryPage(drops, page) {
    const inventoryPageCount = Math.max(1, Math.ceil(drops.length / INVENTORY_PAGE_SIZE))
    const safeInventoryPage = Math.min(page, inventoryPageCount)
    const pagedInventoryDrops = drops.slice((safeInventoryPage - 1) * INVENTORY_PAGE_SIZE, safeInventoryPage * INVENTORY_PAGE_SIZE)
    return { inventoryPageCount, safeInventoryPage, pagedInventoryDrops }
}

/** @param {readonly InventoryDrop[]} drops */
export function getInventoryFilterRows(drops) {
    /** @type {Record<string, number>} */
    const rarity = {}
    /** @type {Record<string, number>} */
    const wear = {}
    for (const drop of drops) {
        if (drop.archived) continue
        const rarityKey = drop.rarity || 'Other'
        const wearKey = drop.wearShort || 'NA'
        rarity[rarityKey] = (rarity[rarityKey] || 0) + 1
        wear[wearKey] = (wear[wearKey] || 0) + 1
    }
    return {
        inventoryRarityRows: RARITY_FILTERS.filter(option => option.value !== 'all').map(option => ({ ...option, count: rarity[option.value] || 0 })),
        inventoryWearRows: WEAR_LABELS.map(label => ({ label, count: wear[label] || 0 })),
    }
}

/**
 * The locked catalog follows the rarity chip, but not inventory search, wear,
 * favorites, archive, sort or page. A single discovered variant unlocks its skin.
 * @param {Record<string, CatalogSkin>} skins
 * @param {Record<string, {skinId?: string}>} pokedex
 * @param {string} rarity
 */
export function getLockedPokedexSkins(skins, pokedex, rarity) {
    const discovered = new Set(Object.values(pokedex).map(skin => skin.skinId))
    const list = []
    for (const skin of Object.values(skins)) {
        if (discovered.has(skin.id)) continue
        if (rarity !== 'all' && skin.rarity?.name !== rarity) continue
        list.push({
            key: `locked::${skin.id}`,
            skinId: skin.id,
            name: skin.name,
            image: skin.image,
            color: skin.rarity?.color || '#777',
            rarity: skin.rarity?.name || 'Unknown',
        })
        if (list.length === MAX_LOCKED_SKINS) break
    }
    return list
}

/** @param {readonly InventoryDrop[]} drops @param {readonly {betAmount?: number, profit?: number}[]} history */
export function getCaseSessionStats(drops, history) {
    const spent = history.reduce((sum, item) => sum + (Number(item.betAmount) || 0), 0)
    const profit = history.reduce((sum, item) => sum + (Number(item.profit) || 0), 0)
    const returnPct = spent > 0 ? Math.max(0, ((spent + profit) / spent) * 100) : 0
    /** @param {'rarity' | 'wearShort'} key */
    const countBy = key => drops.reduce((acc, drop) => {
        const value = drop?.[key] || 'Other'
        acc[value] = (acc[value] || 0) + 1
        return acc
    }, /** @type {Record<string, number>} */ ({}))
    const rarityCounts = countBy('rarity')
    const wearCounts = countBy('wearShort')
    const rarityRows = ['Covert', 'Classified', 'Restricted', 'Mil-Spec Grade'].map(label => ({
        label,
        count: rarityCounts[label] || 0,
        pct: drops.length ? ((rarityCounts[label] || 0) / drops.length) * 100 : 0,
    }))
    const wearRows = WEAR_LABELS.map(label => ({
        label,
        count: wearCounts[label] || 0,
        pct: drops.length ? ((wearCounts[label] || 0) / drops.length) * 100 : 0,
    }))
    return {
        best: drops.slice().sort((a, b) => (Number(b.valueGc) || 0) - (Number(a.valueGc) || 0)).slice(0, 3),
        opened: drops.length,
        profit,
        rarityRows,
        recent: drops.slice(0, 8),
        returnPct,
        spent,
        wearRows,
    }
}
