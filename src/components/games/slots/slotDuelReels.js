/** Deterministic VS expanding-column multiplier duels. */

export const DUEL_MULTIPLIERS = [2, 3, 5, 10, 25, 50, 100]

function roll(rng, key) {
    if (typeof rng !== 'function') return 0.5
    const value = Number(rng(key))
    return Number.isFinite(value) ? Math.min(0.999999999, Math.max(0, value)) : 0.5
}

function isVs(cell) {
    if (!cell) return false
    const id = String(cell.id ?? cell.symbolId ?? '').toLowerCase()
    const type = String(cell.type ?? cell.kind ?? '').toLowerCase()
    return id === 'vs' || id === 'duel' || type === 'vs' || type === 'duel'
}

function pickMultiplier(rng, key, values) {
    return values[Math.min(values.length - 1, Math.floor(roll(rng, key) * values.length))]
}

/**
 * Returns one duel record for every reel containing a VS symbol.
 * `cells` is row-major. A caller may provide `vsColumns` when the VS marker is
 * represented separately from the rendered grid.
 */
export function resolveDuelReels({ cells = [], rows = 0, cols = 0, rng, vsColumns, multipliers = DUEL_MULTIPLIERS, lineCount = 0, context = 'base', freeSpin = false, bonusBuy = false } = {}) {
    const values = Array.isArray(multipliers) && multipliers.length ? multipliers : DUEL_MULTIPLIERS
    const detected = Array.isArray(vsColumns)
        ? vsColumns
        : (() => {
            const found = new Set()
            const width = Number(cols) || (Number(rows) > 0 ? Math.ceil(cells.length / rows) : cells.length)
            cells.forEach((cell, index) => {
                if (isVs(cell)) found.add(width > 0 ? index % width : index)
            })
            return Array.from(found).sort((a, b) => a - b)
        })()
    const duelReels = detected.map((col) => {
        const leftMult = pickMultiplier(rng, `duel:${col}:left`, values)
        const rightMult = pickMultiplier(rng, `duel:${col}:right`, values)
        const winnerMult = Math.max(leftMult, rightMult)
        const appliedLineCount = Number.isFinite(Number(lineCount)) && lineCount > 0 ? Number(lineCount) : 0
        return { col, leftMult, rightMult, winnerMult, appliedLineCount }
    })
    const enriched = freeSpin || bonusBuy || context !== 'base'
    return duelReels.map((duel, index) => enriched ? ({
        ...duel,
        context: freeSpin ? 'free-spin' : (bonusBuy ? 'bonus-buy' : context),
        duelStep: index + 1,
        duelTimeline: [
            { step: 1, phase: 'reveal', col: duel.col, leftMult: duel.leftMult, rightMult: duel.rightMult },
            { step: 2, phase: 'clash', col: duel.col, leftMult: duel.leftMult, rightMult: duel.rightMult, winnerMult: duel.winnerMult },
            { step: 3, phase: 'expand', col: duel.col, winnerMult: duel.winnerMult, appliedLineCount: duel.appliedLineCount },
        ],
    }) : duel)
}

export function expandDuelColumns(cells, duelReels, rows, cols) {
    if (!Array.isArray(cells) || !Array.isArray(duelReels)) return Array.isArray(cells) ? [...cells] : []
    const width = Number(cols) || 0
    const height = Number(rows) || (width > 0 ? Math.ceil(cells.length / width) : 0)
    if (!width || !height) return [...cells]
    const columns = new Set(duelReels.map(item => Number(item.col)))
    return cells.map((cell, index) => {
        if (!columns.has(index % width)) return cell
        if (isVs(cell)) return { ...cell, type: 'wild', expandedByDuel: true }
        return { ...cell, type: 'wild', expandedByDuel: true, source: cell }
    })
}

export function applyDuelMultipliers(wins, duelReels = [], cols = 0) {
    if (!Array.isArray(wins) || !duelReels.length) return Array.isArray(wins) ? wins.map(win => ({ ...win })) : []
    return wins.map(win => {
        const indexes = Array.isArray(win.indexes) ? win.indexes : []
        const factor = cols > 0
            ? duelReels.reduce((product, duel) => {
                const crosses = indexes.some(index => index % cols === duel.col)
                return crosses ? product * (Number(duel.winnerMult) || 1) : product
            }, 1)
            : duelReels.reduce((product, duel) => product * (Number(duel.winnerMult) || 1), 1)
        return factor === 1
            ? { ...win }
            : { ...win, multiplier: Number(win.multiplier || 0) * factor, duelMultiplier: factor }
    })
}
