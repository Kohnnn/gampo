// slotPaylines — describe a template's pay structure for the "How it pays"
// visualizer. Pure + testable. Returns rows of cell-index groups to highlight
// plus a short human explanation, derived from the same evaluation modes the
// engine uses (see slotFactory evaluate*).

export function describePaylines(config = {}) {
    const mode = config.evaluation || config.layout?.evaluation || 'lines'
    const cols = config.layout?.cols || 5
    const rows = config.layout?.rows || 4

    if (mode === 'lines') {
        // Engine pays each row left-to-right from column 0. Highlight each row.
        const groups = []
        for (let r = 0; r < rows; r += 1) {
            const idx = []
            for (let c = 0; c < cols; c += 1) idx.push(r * cols + c)
            groups.push(idx)
        }
        return {
            mode,
            modeLabel: 'Pay lines',
            highlightStrategy: 'row-paths',
            paylineCount: rows,
            groups,
            previewGroups: groups,
            columns: cols,
            rows,
            columnRows: Array.from({ length: cols }, () => rows),
            explain: `${rows} pay lines, each a full row. Matches pay from the leftmost reel on adjacent reels (3+ in a row).`,
        }
    }

    if (mode === 'ways') {
        const previewGroups = [Array.from({ length: Math.min(cols, 3) * rows }, (_, index) => {
            const col = Math.floor(index / rows)
            const row = index % rows
            return row * cols + col
        })]
        return {
            mode,
            modeLabel: 'Ways to win',
            highlightStrategy: 'adjacent-reel-halos',
            waysCount: Math.pow(rows, cols),
            groups: [],
            previewGroups,
            columns: cols,
            rows,
            columnRows: Array.from({ length: cols }, () => rows),
            explain: `Ways pays: any matching symbol on adjacent reels from the left pays, in any row position. Up to ${Math.pow(rows, cols).toLocaleString()} ways.`,
        }
    }

    if (mode === 'megaways') {
        const columnRows = Array.isArray(config.layout?.columnRows) && config.layout.columnRows.length
            ? config.layout.columnRows
            : Array.from({ length: cols }, () => rows)
        const ways = Array.isArray(columnRows) && columnRows.length
            ? columnRows.reduce((m, v) => m * v, 1)
            : 0
        return {
            mode,
            modeLabel: 'Megaways',
            highlightStrategy: 'adjacent-reel-halos',
            waysCount: ways,
            groups: [],
            previewGroups: [Array.from({ length: Math.min(cols, 3) }, (_, col) => {
                const start = columnRows.slice(0, col).reduce((sum, value) => sum + value, 0)
                return Array.from({ length: columnRows[col] || rows }, (_, row) => start + row)
            }).flat()],
            columns: cols,
            rows,
            columnRows: Array.from({ length: cols }, (_, col) => Number(columnRows?.[col]) || rows),
            explain: ways
                ? `Megaways: reels show different symbol counts (${columnRows.join('-')}), giving a fixed ${ways.toLocaleString()} ways to win. Adjacent matches from the left pay.`
                : 'Megaways: each reel shows a different number of symbols, so matches pay across far more ways than fixed lines. Adjacent matches from the left pay.',
        }
    }

    if (mode === 'cluster') {
        const min = config.features?.clusterMin || 5
        return {
            mode,
            modeLabel: 'Cluster pays',
            highlightStrategy: 'cluster-halos',
            clusterMin: min,
            groups: [],
            previewGroups: [Array.from({ length: Math.min(rows * cols, min) }, (_, index) => index)],
            columns: cols,
            rows,
            columnRows: Array.from({ length: cols }, () => rows),
            explain: `Cluster pays: ${min}+ matching symbols touching anywhere on the grid pay together — position-independent.`,
        }
    }

    const min = config.features?.payAnywhereMin || 8
    return {
        mode,
        modeLabel: 'Pay anywhere',
        highlightStrategy: 'board-halos',
        minSymbols: min,
        groups: [],
        previewGroups: [Array.from({ length: Math.min(rows * cols, min) }, (_, index) => index)],
        columns: cols,
        rows,
        columnRows: Array.from({ length: cols }, () => rows),
        explain: `Pay anywhere: ${min}+ matching symbols anywhere on the grid pay, regardless of position.`,
    }
}

/**
 * Return a small, deterministic geometry model for the education drawer.
 * `describePaylines` keeps `groups` faithful to the engine's named payline
 * groups. The preview groups are intentionally illustrative for modes whose
 * winning cells depend on the landed symbols, while preserving the same cell
 * indexing as the evaluator. Megaways uses column-major indexes, exactly as
 * `getCellPositions` and `evaluateMegaways` do in slotFactory.
 *
 * @param {Record<string, any>} config
 * @returns {{ mode: string, columns: number, rows: number, columnRows: number[], groups: number[][], explain: string, modeLabel: string }}
 */
export function getPaylinePreview(config = {}) {
    const description = describePaylines(config)
    return {
        mode: description.mode,
        modeLabel: description.modeLabel,
        columns: description.columns || config.layout?.cols || 5,
        rows: description.rows || config.layout?.rows || 4,
        columnRows: description.columnRows || Array.from({ length: config.layout?.cols || 5 }, () => config.layout?.rows || 4),
        groups: description.previewGroups || description.groups || [],
        explain: description.explain,
    }
}
