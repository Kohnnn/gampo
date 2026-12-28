/**
 * Pure Hold & Spin / coin-lock resolver.
 *
 * The resolver accepts an injected roll function so the slot factory can bind it
 * to the provably-fair round stream. No ambient randomness is used here.
 */

const DEFAULT_JACKPOTS = [
    { tier: 'Mini', multiplier: 15 },
    { tier: 'Minor', multiplier: 40 },
    { tier: 'Major', multiplier: 150 },
    { tier: 'Grand', multiplier: 1000 },
]

function roll(rng, key) {
    if (typeof rng !== 'function') return 0.5
    const value = Number(rng(key))
    if (!Number.isFinite(value)) return 0.5
    return Math.min(0.999999999, Math.max(0, value))
}

function round2(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100
}

function isTriggerCell(cell, triggerIds) {
    if (!cell || typeof cell !== 'object') return false
    const id = String(cell.id ?? cell.symbolId ?? '').toLowerCase()
    const type = String(cell.type ?? cell.kind ?? '').toLowerCase()
    return triggerIds.has(id) || triggerIds.has(type) || ['coin', 'orb', 'scarab'].includes(id) || ['coin', 'orb', 'scarab'].includes(type)
}

function normalizeKind(cell, rng, key) {
    const explicit = String(cell?.kind ?? cell?.type ?? cell?.id ?? '').toLowerCase()
    if (['coin', 'collector', 'doubler', 'jackpot'].includes(explicit)) return explicit
    const value = roll(rng, key)
    if (value < 0.72) return 'coin'
    if (value < 0.84) return 'collector'
    if (value < 0.94) return 'doubler'
    return 'jackpot'
}

function jackpotForBoard(filled, boardSize, jackpots) {
    const source = jackpots.length ? jackpots : DEFAULT_JACKPOTS
    const table = source.map((item, index) => ({
        ...item,
        tier: item.tier || item.name || ['Mini', 'Minor', 'Major', 'Grand'][index] || 'Mini',
    }))
    const byTier = tier => table.find(item => String(item.tier).toLowerCase() === tier.toLowerCase())
    if (filled >= boardSize) return byTier('Grand') || table[table.length - 1]
    if (filled >= boardSize - 2) return byTier('Major') || table[Math.min(2, table.length - 1)]
    if (filled >= boardSize - 5) return byTier('Minor') || table[Math.min(1, table.length - 1)]
    return byTier('Mini') || table[0]
}

function makeLockedCell({ index, kind, value, label }) {
    return { index, kind, value: round2(value), label: label || kind[0].toUpperCase() + kind.slice(1) }
}

function applySpecial(locked, special, rng, key) {
    if (special.kind === 'collector') {
        special.value = round2(locked.reduce((sum, item) => sum + Number(item.value || 0), 0))
        return
    }
    if (special.kind !== 'doubler') return
    const coinIndexes = locked.map((item, index) => item.kind === 'coin' ? index : -1).filter(index => index >= 0)
    const count = Math.min(4, Math.max(2, Math.floor(2 + roll(rng, `${key}:count`) * 3)), coinIndexes.length)
    const selected = new Set()
    for (let i = 0; i < count; i += 1) {
        if (!coinIndexes.length) break
        const pick = Math.floor(roll(rng, `${key}:pick:${i}`) * coinIndexes.length)
        selected.add(coinIndexes[pick])
    }
    selected.forEach(index => {
        locked[index] = { ...locked[index], value: round2(locked[index].value * 2) }
    })
    special.value = round2(selected.size)
}

/**
 * Resolve a deterministic coin-lock feature.
 *
 * `cells` may contain the trigger symbols from the base spin. A caller can set
 * `meterFilled: true` to trigger a feature without six visible symbols.
 */
export function resolveHoldAndSpin({
    cells = [],
    rng,
    meterFilled = false,
    triggered = false,
    triggerCount = 6,
    triggerSymbolIds = ['coin', 'orb', 'scarab'],
    boardSize = 12,
    initialRespins = 3,
    jackpots = DEFAULT_JACKPOTS,
    lockedCells = [],
} = {}) {
    const triggerSet = new Set(triggerSymbolIds.map(item => String(item).toLowerCase()))
    const triggerCells = Array.isArray(cells) ? cells.filter(cell => isTriggerCell(cell, triggerSet)) : []
    const isTriggered = Boolean(triggered || meterFilled || triggerCells.length >= triggerCount || lockedCells.length >= triggerCount)
    if (!isTriggered) {
        return { triggered: false, initialRespins, frames: [], respins: [], timeline: [], totalMultiplier: 0, jackpotTier: null }
    }

    const initial = Array.isArray(lockedCells) && lockedCells.length
        ? lockedCells
        : triggerCells.slice(0, boardSize).map((cell, index) => ({
            index,
            kind: normalizeKind(cell, rng, `initial:${index}`),
            value: Number.isFinite(Number(cell?.value)) ? Number(cell.value) : round2(1 + roll(rng, `initial:value:${index}`) * 24),
            label: cell?.label,
        }))
    const locked = []
    const occupied = new Set()
    initial.slice(0, boardSize).forEach((cell, index) => {
        const position = Number.isInteger(cell?.index) ? cell.index : index
        if (position < 0 || position >= boardSize || occupied.has(position)) return
        const kind = normalizeKind(cell, rng, `seed:${position}`)
        locked.push(makeLockedCell({
            index: position,
            kind,
            value: Number.isFinite(Number(cell?.value)) ? Number(cell.value) : 1 + Math.floor(roll(rng, `seed:value:${position}`) * 25),
            label: cell?.label,
        }))
        occupied.add(position)
    })

    locked.filter(item => item.kind === 'collector' || item.kind === 'doubler').forEach((item, index) => {
        applySpecial(locked, item, rng, `seed:special:${index}`)
    })

    let respinsLeft = Math.max(1, Number(initialRespins) || 3)
    let step = 0
    let jackpotTier = null
    const frames = []
    const maxSteps = Math.max(3, boardSize * 3)
    while (respinsLeft > 0 && step < maxSteps) {
        step += 1
        const newLocks = []
        const emptyIndexes = Array.from({ length: boardSize }, (_, index) => index).filter(index => !occupied.has(index))
        emptyIndexes.forEach(index => {
            const chance = 0.12 + roll(rng, `step:${step}:gate:${index}`) * 0.18
            if (roll(rng, `step:${step}:fill:${index}`) >= chance) return
            const raw = { index }
            const kind = normalizeKind(raw, rng, `step:${step}:kind:${index}`)
            const value = kind === 'jackpot'
                ? jackpotForBoard(locked.length + 1, boardSize, jackpots).multiplier
                : 1 + Math.floor(roll(rng, `step:${step}:value:${index}`) * 25)
            const item = makeLockedCell({ index, kind, value })
            locked.push(item)
            occupied.add(index)
            newLocks.push(item)
        })

        newLocks.filter(item => item.kind === 'collector' || item.kind === 'doubler').forEach((item, index) => {
            applySpecial(locked, item, rng, `step:${step}:special:${index}`)
        })
        if (locked.length >= boardSize) {
            const jackpot = jackpotForBoard(locked.length, boardSize, jackpots)
            jackpotTier = jackpot.tier
        }
        if (newLocks.some(item => item.kind === 'jackpot')) {
            const jackpot = jackpotForBoard(locked.length, boardSize, jackpots)
            jackpotTier = jackpot.tier
        }

        if (newLocks.length) respinsLeft = Math.max(1, Number(initialRespins) || 3)
        else respinsLeft -= 1
        const jackpotAwarded = jackpotTier ? jackpotForBoard(locked.length, boardSize, jackpots) : null
        const jackpot = jackpotAwarded ? { ...jackpotAwarded } : null
        const runningTotal = round2(
            locked.filter(item => item.kind !== 'jackpot')
                .reduce((sum, item) => sum + Number(item.value || 0), 0)
            + (jackpot ? Number(jackpot.multiplier || 0) : 0),
        )
        frames.push({
            step,
            respin: step,
            respinsLeft,
            respinCounter: respinsLeft,
            counterReset: Boolean(newLocks.length),
            resetTo: newLocks.length ? Math.max(1, Number(initialRespins) || 3) : null,
            lockedCells: locked.map(item => ({ ...item })),
            newLocks: newLocks.map(item => ({ ...item })),
            jackpotAwarded: jackpot,
            jackpotTier: jackpot?.tier || null,
            runningTotal,
            potTotal: runningTotal,
        })
    }

    const jackpotAward = jackpotTier
        ? Number(jackpotForBoard(locked.length, boardSize, jackpots).multiplier) || 0
        : 0
    const lockedValue = locked
        .filter(item => item.kind !== 'jackpot')
        .reduce((sum, item) => sum + Number(item.value || 0), 0)
    const totalMultiplier = round2(lockedValue + jackpotAward)
    return {
        triggered: true,
        initialRespins: Math.max(1, Number(initialRespins) || 3),
        frames,
        // Timeline aliases are additive so presentation callers can consume a
        // single semantic name while older callers keep using `frames`.
        respins: frames,
        timeline: frames,
        totalMultiplier,
        jackpotTier,
    }
}

export { DEFAULT_JACKPOTS }
export const HOLD_AND_SPIN_JACKPOTS = DEFAULT_JACKPOTS
