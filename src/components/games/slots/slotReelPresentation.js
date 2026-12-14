import { makeInitialGrid } from './slotFactory'

/** @typedef {ReturnType<typeof makeInitialGrid>[number] & { type?: string, tokenLabel?: string, barCount?: number }} SlotReelSymbol */
/** @typedef {ReturnType<typeof import('./slotFactory').getCellPositions>[number]} SlotCellPosition */

/**
 * A template switch can render once before the reset effect replaces the old board.
 * Use the new template's idle grid if the current symbols cannot fill its layout.
 * @param {import('./slotFeaturePresentation').SlotTemplate} config
 * @param {SlotReelSymbol[]} grid
 * @param {number} expectedSize
 */
export function getSlotDisplayGrid(config, grid, expectedSize) {
    if (grid.length === expectedSize && grid.every(Boolean)) return grid
    return makeInitialGrid(config)
}

/**
 * Columns that became full wild this round, not individual wild symbol positions.
 * @param {readonly import('./slotFeaturePresentation').SlotFeatureEvent[] | undefined} events
 */
export function getWildColumns(events) {
    /** @type {Set<number>} */
    const columns = new Set()
    for (const event of events || []) {
        if ((event.type === 'expanding-wilds' || event.type === 'stacked-wild') && Array.isArray(event.columns)) {
            event.columns.forEach(col => columns.add(col))
        }
    }
    return columns
}
