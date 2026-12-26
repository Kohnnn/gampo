// Strict validation, quarantine, and cross-tab ownership guards for
// persisted Blackjack rounds. All storage access routes through
// `src/utils/storage.js` so quota/availability rules stay centralised.

import { readRaw, removeKey, writeJson, writeRaw } from '../../../utils/storage'
import { rollFromKey } from '../../../utils/fairRng'
import { scoreBlackjackHand } from '../../../utils/simulationMath'

export const BLACKJACK_ACTIVE_ROUND_KEY = 'gampo_blackjack_active_round_v1'
export const BLACKJACK_SETTLED_ROUNDS_KEY = 'gampo_blackjack_settled_rounds_v1'
export const BLACKJACK_CREDIT_KEY = 'gampo_credits'
export const BLACKJACK_HISTORY_KEY = 'gampo_history'
const FAIR_STATE_KEY = 'gampo_pf_state'
const MAX_SETTLED_IDS = 50
const VALID_PHASES = new Set(['playing', 'resolving', 'blocked'])
const VALID_BLOCKED_CODES = new Set(['MANDATORY_DRAW_EXHAUSTED', 'ARITHMETIC_RANGE'])
const VALID_LAST_PHASES = new Set(['playing', 'resolving'])
const VALID_HAND_STATUSES = new Set(['active', 'standing', 'busted', 'surrendered'])
const ROUND_ID_RE = /^bj-[a-z0-9-]{1,85}$/i

export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
export const SUITS = ['S', 'H', 'D', 'C']

function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

function roundCredits(value) {
    return Math.max(0, Number(value.toFixed(2)))
}

function isExactCents(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return false
    const cents = Math.round(value * 100)
    return Number.isSafeInteger(cents) && cents / 100 === value
}

export function isValidCard(card) {
    return Boolean(
        isPlainObject(card)
        && typeof card.rank === 'string'
        && typeof card.suit === 'string'
        && RANKS.includes(card.rank)
        && SUITS.includes(card.suit),
    )
}

function cardsEqual(left, right) {
    return Boolean(left && right && left.rank === right.rank && left.suit === right.suit)
}

export function buildOrderedDeck() {
    const out = []
    for (const suit of SUITS) {
        for (const rank of RANKS) out.push({ rank, suit })
    }
    return out
}

/**
 * Deterministically reconstruct a shuffled shoe on a detached stream copy
 * without reading or mutating `gampo_pf_state`.
 */
export function reconstructShoeDetached(decks, stream, startNonce) {
    const shoe = []
    for (let i = 0; i < decks; i += 1) shoe.push(...buildOrderedDeck())
    let nonce = startNonce
    for (let i = shoe.length - 1; i > 0; i -= 1) {
        nonce += 1
        const roll = rollFromKey(`${stream.serverSeed}:${stream.clientSeed}:${nonce}:blackjack`)
        const j = Math.floor(roll * (i + 1))
        ;[shoe[i], shoe[j]] = [shoe[j], shoe[i]]
    }
    return shoe
}

function isValidStreamState(stream) {
    return Boolean(
        isPlainObject(stream)
        && typeof stream.serverSeed === 'string' && stream.serverSeed.length > 0
        && typeof stream.clientSeed === 'string' && stream.clientSeed.length > 0
        && Number.isSafeInteger(stream.nonce) && stream.nonce >= 0,
    )
}

function parseJsonRaw(raw) {
    if (typeof raw !== 'string') return { ok: false, value: null }
    try {
        return { ok: true, value: JSON.parse(raw) }
    } catch {
        return { ok: false, value: null }
    }
}

export function readRawFairNonce() {
    const raw = readRaw(FAIR_STATE_KEY, null)
    if (raw === null) return 0
    const parsed = parseJsonRaw(raw)
    if (!parsed.ok || !isValidStreamState(parsed.value)) return null
    return parsed.value.nonce
}

function verifyShoeProvenance(saved, stream) {
    const deckCards = saved.decks * 52
    const shuffleRolls = deckCards - 1
    let startNonce

    if (saved.shoeStartNonce !== undefined) {
        if (!Number.isSafeInteger(saved.shoeStartNonce) || saved.shoeStartNonce < 0) return false
        if (saved.shoeStartNonce + shuffleRolls > stream.nonce) return false
        startNonce = saved.shoeStartNonce
    } else {
        // Predecessor snapshot without explicit shoeStartNonce: must match an
        // initial deal drawn directly from the shoe built immediately prior to
        // `stream.nonce`.
        if (stream.nonce < shuffleRolls) return false
        if (saved.hands.length !== 1 || saved.hands[0].cards.length !== 2 || saved.dealer.length !== 2) return false
        if (saved.shoe.length !== deckCards - 4) return false
        startNonce = stream.nonce - shuffleRolls
    }

    const expectedShoe = reconstructShoeDetached(saved.decks, stream, startNonce)
    if (saved.shoe.length > expectedShoe.length) return false

    const suffixStart = expectedShoe.length - saved.shoe.length
    for (let i = 0; i < saved.shoe.length; i += 1) {
        if (!cardsEqual(saved.shoe[i], expectedShoe[suffixStart + i])) return false
    }

    // For an initial four-card deal, verify the dealt cards also match the
    // exact opening order (player[0], dealer[0], player[1], dealer[1]).
    if (saved.shoeStartNonce === undefined) {
        const hand = saved.hands[0]
        if (
            !cardsEqual(hand.cards[0], expectedShoe[0])
            || !cardsEqual(saved.dealer[0], expectedShoe[1])
            || !cardsEqual(hand.cards[1], expectedShoe[2])
            || !cardsEqual(saved.dealer[1], expectedShoe[3])
        ) {
            return false
        }
        const expectedNatural = scoreBlackjackHand(hand.cards) === 21
        const expectedPhase = expectedNatural ? 'resolving' : 'playing'
        if (saved.phase !== expectedPhase) return false
        const expectedInsuranceOffered = !expectedNatural && saved.dealer[0].rank === 'A'
        if (saved.insuranceOffered !== expectedInsuranceOffered) return false
    }

    return true
}

function validateHistoryAndBalance(saved, rawCredits, history) {
    if (rawCredits === null || rawCredits === '') return false
    const credits = Number(rawCredits)
    if (!Number.isFinite(credits) || credits < 0 || rawCredits !== String(credits)) return false
    if (!Array.isArray(history) || history.length === 0) return false

    const seenIds = new Set()
    const roundPrefix = `${saved.roundId}:`
    const dealId = `${saved.roundId}:deal`
    const settleId = `${saved.roundId}:settle`
    const voidRefundId = `${saved.roundId}:void-refund`
    let dealEntry = null
    let roundDebitTotal = 0

    for (const row of history) {
        if (!isPlainObject(row)) return false
        if (typeof row.id !== 'string' || row.id.length === 0) return false
        if (seenIds.has(row.id)) return false
        seenIds.add(row.id)
        if (typeof row.amount !== 'number' || !Number.isFinite(row.amount)) return false
        if (typeof row.balance !== 'number' || !Number.isFinite(row.balance)) return false

        if (row.id === settleId || row.id === voidRefundId) return false
        if (row.id.startsWith(roundPrefix)) {
            if (row.type !== 'bet') return false
            if (row.amount >= 0) return false
            roundDebitTotal = roundCredits(roundDebitTotal + Math.abs(row.amount))
            if (row.id === dealId) {
                if (row.label !== 'Blackjack') return false
                if (row.amount !== -roundCredits(saved.originalBet)) return false
                dealEntry = row
            }
        }
    }

    if (!dealEntry) return false
    const expectedTotalDebit = roundCredits(saved.activeBet + saved.insurance)
    if (roundDebitTotal !== expectedTotalDebit) return false

    // The latest history entry must belong to this active round and match the
    // persisted credit balance so a settled or diverged wallet is never resumed.
    const newest = history[0]
    if (!newest.id.startsWith(roundPrefix)) return false
    if (roundCredits(newest.balance) !== roundCredits(credits)) return false

    return true
}

function validateRoundShape(saved) {
    if (!isPlainObject(saved) || saved.version !== 1) return false
    if (typeof saved.roundId !== 'string' || !ROUND_ID_RE.test(saved.roundId)) return false
    if (!VALID_PHASES.has(saved.phase)) return false
    if (!Number.isSafeInteger(saved.decks) || saved.decks < 1 || saved.decks > 8) return false
    if (typeof saved.hitsSoft17 !== 'boolean') return false
    if (typeof saved.insuranceOffered !== 'boolean') return false
    if (!isExactCents(saved.insurance)) return false
    if (!isExactCents(saved.originalBet) || saved.originalBet <= 0) return false
    if (!isExactCents(saved.activeBet) || saved.activeBet <= 0) return false

    if (!Array.isArray(saved.hands) || saved.hands.length === 0 || saved.hands.length > 4) return false
    if (!Number.isSafeInteger(saved.activeHandIndex) || saved.activeHandIndex < 0 || saved.activeHandIndex >= saved.hands.length) return false

    if (!Array.isArray(saved.dealer) || saved.dealer.length < 2 || !saved.dealer.every(isValidCard)) return false
    if (!Array.isArray(saved.shoe) || !saved.shoe.every(isValidCard)) return false

    let wagerSum = 0
    for (const hand of saved.hands) {
        if (!isPlainObject(hand)) return false
        if (!Array.isArray(hand.cards) || hand.cards.length < 2 || !hand.cards.every(isValidCard)) return false
        if (!isExactCents(hand.wager) || hand.wager <= 0) return false
        if (!VALID_HAND_STATUSES.has(hand.status)) return false
        if (typeof hand.doubled !== 'boolean') return false
        if (typeof hand.surrendered !== 'boolean') return false
        if (typeof hand.isSplitAces !== 'boolean') return false
        if (typeof hand.fromSplit !== 'boolean') return false
        wagerSum = roundCredits(wagerSum + hand.wager)
    }

    if (wagerSum !== roundCredits(saved.activeBet)) return false
    if (saved.hands.length === 1 && !saved.hands[0].doubled && !saved.hands[0].fromSplit) {
        if (saved.hands[0].wager !== saved.originalBet) return false
    }

    if (saved.phase === 'blocked') {
        const inc = saved.blockedIncident
        if (!isPlainObject(inc)) return false
        if (!VALID_BLOCKED_CODES.has(inc.code)) return false
        if (inc.roundId !== saved.roundId) return false
        if (!isExactCents(inc.acceptedStake)) return false
        if (roundCredits(inc.acceptedStake) !== roundCredits(saved.activeBet + saved.insurance)) return false
        if (!VALID_LAST_PHASES.has(inc.lastValidPhase)) return false
        if (inc.age !== 'unknown') return false
    } else if (saved.blockedIncident !== undefined && saved.blockedIncident !== null) {
        return false
    }

    return true
}

/**
 * Inspect persisted Blackjack storage without performing any mutation.
 * Returns:
 *   { status: 'none', round: null, reason: null }
 *   { status: 'admitted', round: <validated snapshot>, reason: null }
 *   { status: 'quarantined', round: null, reason: <string> }
 */
export function inspectSavedBlackjackRound() {
    const rawRound = readRaw(BLACKJACK_ACTIVE_ROUND_KEY, null)
    if (rawRound === null) {
        return { status: 'none', round: null, reason: null }
    }

    const parsedRound = parseJsonRaw(rawRound)
    if (!parsedRound.ok || !validateRoundShape(parsedRound.value)) {
        return { status: 'quarantined', round: null, reason: 'invalid-round-snapshot' }
    }
    const saved = parsedRound.value

    if (isRoundSettledInStorage(saved.roundId)) {
        return { status: 'quarantined', round: null, reason: 'already-settled' }
    }

    const rawHistory = readRaw(BLACKJACK_HISTORY_KEY, null)
    const parsedHistory = parseJsonRaw(rawHistory)
    if (!parsedHistory.ok) {
        return { status: 'quarantined', round: null, reason: 'invalid-history' }
    }

    const rawCredits = readRaw(BLACKJACK_CREDIT_KEY, null)
    if (!validateHistoryAndBalance(saved, rawCredits, parsedHistory.value)) {
        return { status: 'quarantined', round: null, reason: 'unmatched-debit-or-balance' }
    }

    const rawStream = readRaw(FAIR_STATE_KEY, null)
    const parsedStream = parseJsonRaw(rawStream)
    if (!parsedStream.ok || !isValidStreamState(parsedStream.value)) {
        return { status: 'quarantined', round: null, reason: 'invalid-fair-stream' }
    }

    if (!verifyShoeProvenance(saved, parsedStream.value)) {
        return { status: 'quarantined', round: null, reason: 'shoe-provenance-mismatch' }
    }

    return { status: 'admitted', round: saved, reason: null }
}

export function writeSavedBlackjackRound(snapshot) {
    return writeJson(BLACKJACK_ACTIVE_ROUND_KEY, { version: 1, ...snapshot })
}

export function clearSavedBlackjackRound() {
    return removeKey(BLACKJACK_ACTIVE_ROUND_KEY)
}

function readSettledRoundIds() {
    const raw = readRaw(BLACKJACK_SETTLED_ROUNDS_KEY, null)
    if (raw === null) return []
    const parsed = parseJsonRaw(raw)
    return parsed.ok && Array.isArray(parsed.value)
        ? parsed.value.filter(id => typeof id === 'string' && id.length > 0)
        : []
}

export function markRoundSettledInStorage(roundId) {
    if (typeof roundId !== 'string' || !roundId) return false
    const existing = readSettledRoundIds()
    if (existing.includes(roundId)) return true
    const next = [roundId, ...existing].slice(0, MAX_SETTLED_IDS)
    return writeJson(BLACKJACK_SETTLED_ROUNDS_KEY, next)
}

export function isRoundSettledInStorage(roundId) {
    if (typeof roundId !== 'string' || !roundId) return false
    if (readSettledRoundIds().includes(roundId)) return true
    const rawHistory = readRaw(BLACKJACK_HISTORY_KEY, null)
    const parsed = parseJsonRaw(rawHistory)
    if (!parsed.ok || !Array.isArray(parsed.value)) return false
    const settleId = `${roundId}:settle`
    const voidRefundId = `${roundId}:void-refund`
    return parsed.value.some(row => isPlainObject(row) && (row.id === settleId || row.id === voidRefundId))
}

/**
 * Atomically persist credits, history receipt, and active Blackjack snapshot
 * (or clear the snapshot + record settlement marker), rolling back all touched
 * keys if any write fails (e.g. storage quota exhaustion).
 */
export function commitBlackjackStorageAtomic({ nextBalance, nextTransactions, snapshot = null, clearRoundId = null }) {
    const prevCredits = readRaw(BLACKJACK_CREDIT_KEY, null)
    const prevHistory = readRaw(BLACKJACK_HISTORY_KEY, null)
    const prevRound = readRaw(BLACKJACK_ACTIVE_ROUND_KEY, null)
    const prevSettled = readRaw(BLACKJACK_SETTLED_ROUNDS_KEY, null)

    const rollback = () => {
        if (prevCredits === null) removeKey(BLACKJACK_CREDIT_KEY)
        else writeRaw(BLACKJACK_CREDIT_KEY, prevCredits)
        if (prevHistory === null) removeKey(BLACKJACK_HISTORY_KEY)
        else writeRaw(BLACKJACK_HISTORY_KEY, prevHistory)
        if (prevRound === null) removeKey(BLACKJACK_ACTIVE_ROUND_KEY)
        else writeRaw(BLACKJACK_ACTIVE_ROUND_KEY, prevRound)
        if (prevSettled === null) removeKey(BLACKJACK_SETTLED_ROUNDS_KEY)
        else writeRaw(BLACKJACK_SETTLED_ROUNDS_KEY, prevSettled)
    }

    if (!writeRaw(BLACKJACK_CREDIT_KEY, nextBalance)) {
        rollback()
        return { ok: false, code: 'storage-write-failed' }
    }
    if (!writeJson(BLACKJACK_HISTORY_KEY, nextTransactions)) {
        rollback()
        return { ok: false, code: 'storage-write-failed' }
    }
    if (snapshot !== null) {
        if (!writeSavedBlackjackRound(snapshot)) {
            rollback()
            return { ok: false, code: 'storage-write-failed' }
        }
    } else if (clearRoundId !== null) {
        if (!markRoundSettledInStorage(clearRoundId) || !clearSavedBlackjackRound()) {
            rollback()
            return { ok: false, code: 'storage-write-failed' }
        }
    }
    return { ok: true }
}

/**
 * Verify that `roundId` is still the live active round in shared storage and
 * has not been settled or superseded by a peer tab.
 */
export function isRoundStillActiveInStorage(roundId) {
    if (typeof roundId !== 'string' || !roundId) return false
    if (isRoundSettledInStorage(roundId)) return false
    const rawRound = readRaw(BLACKJACK_ACTIVE_ROUND_KEY, null)
    const parsed = parseJsonRaw(rawRound)
    return Boolean(parsed.ok && isPlainObject(parsed.value) && parsed.value.roundId === roundId)
}
