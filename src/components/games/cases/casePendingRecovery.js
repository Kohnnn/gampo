import { readJson, writeJson, removeKey } from '../../../utils/storage'

export const CASES_PENDING_KEY = 'gampo_cases_pending_v1'
export const CASES_SETTLED_IDS_KEY = 'gampo_cases_settled_ids_v1'
const MAX_SETTLED_IDS = 64
const fallbackSettledIds = []

function recordFallbackSettledId(id) {
    const existingIdx = fallbackSettledIds.indexOf(id)
    if (existingIdx !== -1) fallbackSettledIds.splice(existingIdx, 1)
    fallbackSettledIds.push(id)
    while (fallbackSettledIds.length > MAX_SETTLED_IDS) fallbackSettledIds.shift()
}

export function resetCaseRecoveryFallbackForTests() {
    fallbackSettledIds.length = 0
}

function isValidPick(pick) {
    return Boolean(pick && typeof pick === 'object' && typeof pick.skinId === 'string' && Number.isFinite(Number(pick.valueGc)))
}

function isValidPendingRound(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    if (typeof raw.id !== 'string' || !raw.id) return null
    if (!raw.caseData || typeof raw.caseData !== 'object' || typeof raw.caseData.id !== 'string' || typeof raw.caseData.name !== 'string') return null
    const stake = Number(raw.stake)
    const rows = Number(raw.rows)
    if (!Number.isFinite(stake) || stake <= 0) return null
    if (!Number.isInteger(rows) || rows <= 0) return null
    if (!Array.isArray(raw.picks) || raw.picks.length === 0 || raw.picks.length !== rows || !raw.picks.every(isValidPick)) return null
    return {
        id: raw.id,
        caseData: {
            id: raw.caseData.id,
            name: raw.caseData.name,
            openPriceGc: Number.isFinite(Number(raw.caseData.openPriceGc)) ? Number(raw.caseData.openPriceGc) : undefined,
        },
        rows,
        stake,
        picks: raw.picks,
        createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0,
    }
}

export function readPendingCaseRound() {
    const raw = readJson(CASES_PENDING_KEY, null)
    return isValidPendingRound(raw)
}

export function writePendingCaseRound(round) {
    const validated = isValidPendingRound(round)
    if (!validated) return false
    return writeJson(CASES_PENDING_KEY, validated)
}

export function clearPendingCaseRound(id) {
    if (typeof id === 'string' && id) {
        const current = readPendingCaseRound()
        if (current && current.id !== id) return false
    }
    return removeKey(CASES_PENDING_KEY)
}

function readSettledIds() {
    const raw = readJson(CASES_SETTLED_IDS_KEY, [])
    if (!Array.isArray(raw)) return []
    return raw.filter(item => typeof item === 'string' && item.length > 0)
}

export function hasSettledCaseRound(id) {
    if (typeof id !== 'string' || !id) return false
    return readSettledIds().includes(id) || fallbackSettledIds.includes(id)
}

export function markSettledCaseRound(id) {
    if (typeof id !== 'string' || !id) return false
    const ids = readSettledIds().filter(existing => existing !== id)
    ids.push(id)
    const trimmed = ids.length > MAX_SETTLED_IDS ? ids.slice(ids.length - MAX_SETTLED_IDS) : ids
    const saved = writeJson(CASES_SETTLED_IDS_KEY, trimmed)
    if (!saved) recordFallbackSettledId(id)
    return saved
}
