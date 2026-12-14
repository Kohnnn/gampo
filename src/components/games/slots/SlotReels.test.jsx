import { describe, expect, it, vi } from 'vitest'
import { Children } from 'react'
import { getCellPositions, getSlotTemplate, makeInitialGrid } from './slotFactory'
import { getSlotDisplayGrid, getWildColumns } from './slotReelPresentation'
import { renderSlotReels } from './SlotReels'

function collect(element, test) {
    if (!element || typeof element !== 'object' || !element.props) return []
    const matches = test(element) ? [element] : []
    Children.forEach(element.props.children, child => matches.push(...collect(child, test)))
    return matches
}

const classed = name => element => element.props.className?.split(/\s+/).includes(name)

function reels(config, overrides = {}) {
    const cellPositions = getCellPositions(config)
    return renderSlotReels({
        config, cellPositions, displayGrid: makeInitialGrid(config), stageFullscreen: false,
        reelFrameRef: { current: null }, running: false, stoppedCols: config.layout.cols,
        anticipating: false, anticipationScatters: { have: 0, need: 0 }, lockedCols: new Set(),
        toggleColLock: () => {}, wildColumns: new Set(), lastResult: null, winningCells: [],
        cascadePopCells: [], stickyWilds: [], cascadeStepIndex: -1, cascadeTraceCells: [],
        retriggerFlyers: [], retriggerPop: null, showPaylines: false, paylinesInfo: { groups: [], explain: '' },
        ...overrides,
    })
}

describe('slot reel presentation', () => {
    it('shows the smaller template’s idle symbols immediately when switching from a larger board', () => {
        const vault = getSlotTemplate('vault-rush')
        const bars = getSlotTemplate('bars')
        const expectedSize = getCellPositions(bars).length
        const displayGrid = getSlotDisplayGrid(bars, makeInitialGrid(vault), expectedSize)
        const cells = collect(reels(bars, { displayGrid }), classed('slot-cell'))
        expect(cells.map(cell => cell.props['data-slot-cell-index'])).toEqual(Array.from({ length: expectedSize }, (_, index) => index))
        expect(collect(reels(bars, { displayGrid }), element => element.props['data-slot-symbol-label'] != null)
            .map(label => label.props['data-slot-symbol-label'])).toEqual(makeInitialGrid(bars).map(symbol => symbol.id))
    })

    it('keeps variable-height Megaways columns focusable with column-major cell indexes', () => {
        const config = getSlotTemplate('phoenix-megaways')
        const toggleColLock = vi.fn()
        const board = reels(config, { lockedCols: new Set([1]), toggleColLock })
        const columns = collect(board, classed('slot-megaways-col'))
        const firstColumnRows = config.layout.columnRows[0]
        expect(columns.map(column => Children.count(column.props.children))).toEqual(config.layout.columnRows)
        expect(columns[1].type).toBe('button')
        expect(columns[1].props['aria-label']).toBe('Unfreeze column 2 reel animation')
        expect(columns[1].props['aria-pressed']).toBe(true)
        expect(collect(columns[1], classed('slot-cell'))[0].props['data-slot-cell-index']).toBe(firstColumnRows)
        columns[1].props.onClick()
        expect(toggleColLock).toHaveBeenCalledExactlyOnceWith(1)
    })

    it('highlights the full wild column once it stops, but never for a single wild symbol', () => {
        const config = getSlotTemplate('vault-rush')
        const wildColumns = getWildColumns([{ type: 'expanding-wilds', columns: [1] }, { type: 'wilds', columns: [0] }])
        const render = stoppedCols => reels(config, { running: true, stoppedCols, wildColumns })
        expect(collect(render(1), classed('wild-column'))).toEqual([])
        expect(collect(render(2), classed('wild-column')).map(cell => cell.props['data-slot-cell-index'])).toEqual([1, 6, 11, 16])
    })
})
