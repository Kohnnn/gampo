// Authoritative IndexedDB ledger bridge for settled Blackjack rounds.
// Opened lazily ONLY when recording a genuine settled round — never on page
// mount or on quarantined predecessor storage — so malformed profiles never
// instantiate the `gampo_authority` database.

import { Authority } from './authority.js'

let authorityPromise = null

async function openSharedAuthority() {
    if (typeof globalThis.indexedDB === 'undefined') return null
    if (!authorityPromise) {
        authorityPromise = Authority.open(globalThis.indexedDB, {
            writerSessionId: `bj-${Date.now()}`,
        }).catch(() => {
            authorityPromise = null
            return null
        })
    }
    return authorityPromise
}

/**
 * Record a settled Blackjack round idempotently in the single `gampo_authority`
 * IndexedDB database. Because `Authority.settleRound` keys on `operationId`
 * inside a single readwrite transaction, concurrent or replayed calls for the
 * same `roundId` coalesce into one operation, one round, and one final.
 */
export async function recordBlackjackAuthorityFinal({
    roundId,
    stake,
    payout,
    balanceBeforeRound,
    selected,
}) {
    if (typeof roundId !== 'string' || !roundId) return null
    const authority = await openSharedAuthority()
    if (!authority) return null

    const safeStake = Number(stake)
    const safePayout = Number(payout)
    if (!Number.isFinite(safeStake) || safeStake < 0) return null
    if (!Number.isFinite(safePayout) || safePayout < 0) return null

    try {
        // Align the IndexedDB wallet baseline on first write (or when syncing
        // an already-funded localStorage wallet) so `settleRound` reflects the
        // pre-round balance without double-charging an already debited stake.
        const currentWallet = await authority.readWallet()
        if (currentWallet.revision === 0 && Number.isFinite(balanceBeforeRound) && balanceBeforeRound >= safeStake) {
            await authority.idb.readwrite(['wallet'], async (stores) => {
                const existing = await stores.wallet.get('current')
                if (!existing) {
                    await stores.wallet.put({
                        id: 'current',
                        balance: Number(balanceBeforeRound.toFixed(2)),
                        revision: 0,
                    })
                }
            })
        }

        const exitKind = safePayout > safeStake
            ? 'win'
            : safePayout === safeStake
                ? 'push'
                : 'loss'

        return await authority.settleRound(roundId, {
            exitKind,
            stake: safeStake,
            payout: safePayout,
            label: 'Blackjack',
            selected,
        })
    } catch {
        return null
    }
}

export function resetBlackjackAuthorityHandleForTests() {
    authorityPromise = null
}
