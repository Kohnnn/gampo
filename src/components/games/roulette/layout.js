// Roulette layout helpers and bet definitions.
// European single-zero wheel.

export function resolveRouletteTicket(bets = [], lastChips = [], mode) {
    const activeBets = !bets.length && (mode === 'manual' || mode === 'auto') ? lastChips : bets
    return { bets: activeBets, stake: activeBets.reduce((sum, bet) => sum + bet.amount, 0) }
}

export const WHEEL_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26]

export const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])

export function colorOf(n) {
    if (n === 0) return 'green'
    return RED_NUMBERS.has(n) ? 'red' : 'black'
}

// Racetrack groups (European)
export const VOISINS = [22, 18, 29, 7, 28, 12, 35, 3, 26, 0, 32, 15, 19, 4, 21, 2, 25] // 17 numbers
export const TIER = [27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33] // 12 numbers
export const ORPHELINS = [17, 34, 6, 1, 20, 14, 31, 9] // 8 numbers
export const ZERO_NEIGHBOURS = [12, 35, 3, 26, 0, 32, 15] // 7 numbers around zero

// French call bets are bundles of ordinary European inside bets. Keeping the
// legs explicit lets the ticket, undo stack, and settlement engine treat every
// chip exactly like a player placing it on the felt.
export const FRENCH_CALL_BETS = [
    {
        id: 'voisins-du-zero',
        label: 'Voisins du Zéro',
        shortLabel: 'Voisins',
        chips: 9,
        legs: [
            { type: 'street', params: { ns: [0, 2, 3] }, count: 2 },
            { type: 'corner', params: { ns: [25, 26, 28, 29] }, count: 2 },
            { type: 'split', params: { ns: [4, 7] } },
            { type: 'split', params: { ns: [12, 15] } },
            { type: 'split', params: { ns: [18, 21] } },
            { type: 'split', params: { ns: [19, 22] } },
            { type: 'split', params: { ns: [32, 35] } },
        ],
    },
    {
        id: 'tiers-du-cylindre',
        label: 'Tiers du Cylindre',
        shortLabel: 'Tiers',
        chips: 6,
        legs: [
            { type: 'split', params: { ns: [5, 8] } },
            { type: 'split', params: { ns: [10, 11] } },
            { type: 'split', params: { ns: [13, 16] } },
            { type: 'split', params: { ns: [23, 24] } },
            { type: 'split', params: { ns: [27, 30] } },
            { type: 'split', params: { ns: [33, 36] } },
        ],
    },
    {
        id: 'orphelins',
        label: 'Orphelins',
        shortLabel: 'Orphelins',
        chips: 5,
        legs: [
            { type: 'straight', params: { n: 1 } },
            { type: 'split', params: { ns: [6, 9] } },
            { type: 'split', params: { ns: [14, 17] } },
            { type: 'split', params: { ns: [17, 20] } },
            { type: 'split', params: { ns: [31, 34] } },
        ],
    },
    {
        id: 'zero',
        label: 'Zero',
        shortLabel: 'Zero',
        chips: 4,
        legs: [
            { type: 'split', params: { ns: [0, 3] } },
            { type: 'split', params: { ns: [12, 15] } },
            { type: 'straight', params: { n: 26 } },
            { type: 'split', params: { ns: [32, 35] } },
        ],
    },
]

// Returns the neighbours-of-N (N + adjacent on each side, default ±2).
export function neighboursOf(n, span = 2) {
    const idx = WHEEL_ORDER.indexOf(n)
    if (idx < 0) return []
    const out = []
    for (let i = -span; i <= span; i++) {
        out.push(WHEEL_ORDER[(idx + i + WHEEL_ORDER.length) % WHEEL_ORDER.length])
    }
    return out
}

// Bet types -> { numbers: int[], payoutMultiplier: number (decimal "stake-back included") }
export function makeBet(type, params = {}) {
    switch (type) {
        case 'straight': return { numbers: [params.n], payout: 36 }
        case 'split': return { numbers: params.ns, payout: 18 }
        case 'street': return { numbers: params.ns, payout: 12 }
        case 'corner': return { numbers: params.ns, payout: 9 }
        case 'sixline': return { numbers: params.ns, payout: 6 }
        case 'red': return { numbers: [...RED_NUMBERS], payout: 2 }
        case 'black': return { numbers: Array.from({ length: 36 }, (_, i) => i + 1).filter(n => !RED_NUMBERS.has(n)), payout: 2 }
        case 'even': return { numbers: Array.from({ length: 18 }, (_, i) => (i + 1) * 2), payout: 2 }
        case 'odd': return { numbers: Array.from({ length: 18 }, (_, i) => i * 2 + 1), payout: 2 }
        case 'low': return { numbers: Array.from({ length: 18 }, (_, i) => i + 1), payout: 2 }
        case 'high': return { numbers: Array.from({ length: 18 }, (_, i) => i + 19), payout: 2 }
        case 'dozen1': return { numbers: Array.from({ length: 12 }, (_, i) => i + 1), payout: 3 }
        case 'dozen2': return { numbers: Array.from({ length: 12 }, (_, i) => i + 13), payout: 3 }
        case 'dozen3': return { numbers: Array.from({ length: 12 }, (_, i) => i + 25), payout: 3 }
        case 'col1': return { numbers: [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34], payout: 3 }
        case 'col2': return { numbers: [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35], payout: 3 }
        case 'col3': return { numbers: [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36], payout: 3 }
        case 'voisins': return { numbers: VOISINS, payout: 36 / VOISINS.length }
        case 'tier': return { numbers: TIER, payout: 36 / TIER.length }
        case 'orphelins': return { numbers: ORPHELINS, payout: 36 / ORPHELINS.length }
        case 'zeroNeighbours': return { numbers: ZERO_NEIGHBOURS, payout: 36 / ZERO_NEIGHBOURS.length }
        case 'neighbours': {
            const ns = neighboursOf(params.n, params.span || 2)
            return { numbers: ns, payout: 36 / ns.length }
        }
        default: return { numbers: [], payout: 0 }
    }
}

// QA019: phone reachability. The mobile cascade in `roulette.css` lays 1-36 out
// three per row with a full-width zero, so a number is reachable when the row it
// sits in fits the viewport without horizontal clipping. Cells are `minmax(0,1fr)`,
// i.e. they shrink rather than overflow, so the risk is an unusably narrow target
// rather than a hidden column. `minTouch` is the 44px the outside-bet cells
// declare, so "reachable" means "tappable", not merely "present in the DOM".
export const PHONE_BOARD = {
    columns: 3,
    gap: 6,
    boardPadding: 6,
    border: 3,
    stagePadding: 10,
    minTouch: 44,
}

// Arithmetic only: this is the declared fit, not a native measurement.
export function roulettePhoneBoard(viewportWidth, metrics = PHONE_BOARD) {
    const width = Number(viewportWidth) || 0
    const chrome = 2 * (metrics.stagePadding + metrics.border + metrics.boardPadding)
    const available = width - chrome
    const cellWidth = (available - (metrics.columns - 1) * metrics.gap) / metrics.columns
    return {
        columns: metrics.columns,
        // Twelve rows hold 1-36; the zero owns a full row of its own.
        rows: Math.ceil(36 / metrics.columns) + 1,
        available,
        cellWidth,
        fits: available > 0 && cellWidth >= metrics.minTouch,
    }
}

export function buildRouletteCoverage(bets = []) {
    const map = new Map()
    for (const bet of bets || []) {
        const amount = Number(bet?.amount) || 0
        const made = makeBet(bet?.type, bet?.params || {})
        const isStraight = bet?.type === 'straight'
        for (const n of made.numbers) {
            if (!Number.isInteger(n) || n < 0 || n > 36) continue
            const current = map.get(n) || {
                number: n,
                straightAmount: 0,
                coveredAmount: 0,
                coverCount: 0,
                bets: [],
            }
            if (isStraight) {
                current.straightAmount += amount
            } else {
                current.coveredAmount += amount
                current.coverCount += 1
            }
            current.bets.push({
                type: bet.type,
                params: bet.params || {},
                amount,
                payout: made.payout,
                isStraight,
            })
            map.set(n, current)
        }
    }
    return map
}
