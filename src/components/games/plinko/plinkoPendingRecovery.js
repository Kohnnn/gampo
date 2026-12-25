import { readJson, writeJson, removeKey } from '../../../utils/storage'

export const PLINKO_PENDING_KEY = 'gampo_plinko_pending_v1'
export const PLINKO_SETTLED_IDS_KEY = 'gampo_plinko_settled_ids_v1'
const MAX_SETTLED_IDS = 128

function normalizePendingDrop(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    if (typeof raw.id !== 'string' || !raw.id) return null
    const betAmount = Number(raw.betAmount)
    const cost = Number(raw.cost)
    const ballBonus = Number(raw.ballBonus)
    const rows = Number(raw.rows)
    const binIndex = Number(raw.binIndex)
    const multiplier = Number(raw.multiplier)
    if (!Number.isFinite(betAmount) || betAmount <= 0) return null
    if (!Number.isFinite(cost) || cost <= 0) return null
    if (!Number.isFinite(ballBonus) || ballBonus <= 0) return null
    if (!Number.isInteger(rows) || rows <= 0) return null
    if (!Number.isInteger(binIndex) || binIndex < 0) return null
    if (!Number.isFinite(multiplier) || multiplier < 0) return null
    if (typeof raw.ballType !== 'string' || !raw.ballType) return null
    if (typeof raw.risk !== 'string' || !raw.risk) return null
    return {
        id: raw.id,
        betAmount,
        cost,
        ballType: raw.ballType,
        ballBonus,
        rows,
        risk: raw.risk,
        binIndex,
        multiplier,
        createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0,
    }
}

export function readPendingPlinkoDrops() {
    const raw = readJson(PLINKO_PENDING_KEY, null)
    if (!Array.isArray(raw)) return []
    return raw.map(normalizePendingDrop).filter(Boolean)
}

export function addPendingPlinkoDrop(drop) {
    const normalized = normalizePendingDrop(drop)
    if (!normalized) return false
    const existing = readPendingPlinkoDrops().filter(item => item.id !== normalized.id)
    existing.push(normalized)
    return writeJson(PLINKO_PENDING_KEY, existing)
}

export function removePendingPlinkoDrop(id) {
    if (typeof id !== 'string' || !id) return false
    const existing = readPendingPlinkoDrops()
    const next = existing.filter(item => item.id !== id)
    if (next.length === 0) return removeKey(PLINKO_PENDING_KEY)
    return writeJson(PLINKO_PENDING_KEY, next)
}

function readSettledIds() {
    const raw = readJson(PLINKO_SETTLED_IDS_KEY, [])
    if (!Array.isArray(raw)) return []
    return raw.filter(item => typeof item === 'string' && item.length > 0)
}

export function hasSettledPlinkoDrop(id) {
    if (typeof id !== 'string' || !id) return false
    return readSettledIds().includes(id)
}

export function markSettledPlinkoDrop(id) {
    if (typeof id !== 'string' || !id) return false
    const ids = readSettledIds().filter(existing => existing !== id)
    ids.push(id)
    const trimmed = ids.length > MAX_SETTLED_IDS ? ids.slice(ids.length - MAX_SETTLED_IDS) : ids
    return writeJson(PLINKO_SETTLED_IDS_KEY, trimmed)
}
