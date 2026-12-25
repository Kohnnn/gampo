// Authoritative IndexedDB ledger bridge for settled Blackjack rounds.
// Opened lazily ONLY when recording a genuine settled round — never on page
// mount or on quarantined predecessor storage — so malformed profiles never
// instantiate the `gampo_authority` database.

import { Authority } from './authority.js'
import { DB_NAME, txDone } from './idb.js'

let authorityPromise = null

function requestToPromise(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}

function emptyAuthoritySnapshot(storageError = null) {
    return {
        hasDatabase: false,
        storageError,
        meta: null,
        wallet: null,
        operations: [],
        rounds: [],
        finals: [],
    }
}

/**
 * Non-creating, strictly read-only snapshot of the `gampo_authority` IndexedDB
 * database for the Observatory UI. Checks `indexedDB.databases()` BEFORE
 * opening so fresh or malformed-predecessor profiles NEVER instantiate or
 * mutate `gampo_authority`.
 */
export async function readBlackjackAuthoritySnapshot(idbFactory = globalThis.indexedDB) {
    if (!idbFactory || typeof idbFactory.open !== 'function' || typeof idbFactory.databases !== 'function') {
        return emptyAuthoritySnapshot(null)
    }

    let databases
    try {
        databases = await idbFactory.databases()
    } catch (err) {
        return emptyAuthoritySnapshot(err instanceof Error ? err.message : 'Unable to enumerate IndexedDB')
    }

    if (!Array.isArray(databases) || !databases.some((entry) => entry && entry.name === DB_NAME)) {
        return emptyAuthoritySnapshot(null)
    }

    let db = null
    try {
        db = await new Promise((resolve, reject) => {
            const req = idbFactory.open(DB_NAME)
            req.onupgradeneeded = () => {
                // Defensive abort: read-only inspection must never create or upgrade schema.
                try {
                    req.transaction?.abort()
                } catch {
                    /* ignore */
                }
            }
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error || new Error('Unable to open authority database'))
            req.onblocked = () => reject(new Error('Authority database open blocked'))
        })

        const storeNames = ['meta', 'wallet', 'operations', 'rounds', 'finals'].filter((name) =>
            db.objectStoreNames.contains(name)
        )
        if (storeNames.length === 0) {
            return {
                hasDatabase: true,
                storageError: null,
                meta: null,
                wallet: null,
                operations: [],
                rounds: [],
                finals: [],
            }
        }

        const tx = db.transaction(storeNames, 'readonly')
        const done = txDone(tx)
        done.catch(() => {})

        const metaReq = storeNames.includes('meta')
            ? requestToPromise(tx.objectStore('meta').get('current'))
            : Promise.resolve(null)
        const walletReq = storeNames.includes('wallet')
            ? requestToPromise(tx.objectStore('wallet').get('current'))
            : Promise.resolve(null)
        const opsReq = storeNames.includes('operations')
            ? requestToPromise(tx.objectStore('operations').getAll())
            : Promise.resolve([])
        const roundsReq = storeNames.includes('rounds')
            ? requestToPromise(tx.objectStore('rounds').getAll())
            : Promise.resolve([])
        const finalsReq = storeNames.includes('finals')
            ? requestToPromise(tx.objectStore('finals').getAll())
            : Promise.resolve([])

        const [meta, wallet, operations, rounds, finals] = await Promise.all([
            metaReq,
            walletReq,
            opsReq,
            roundsReq,
            finalsReq,
        ])
        await done

        return {
            hasDatabase: true,
            storageError: null,
            meta: meta ?? null,
            wallet: wallet ?? null,
            operations: Array.isArray(operations) ? operations : [],
            rounds: Array.isArray(rounds) ? rounds : [],
            finals: Array.isArray(finals) ? finals : [],
        }
    } catch (err) {
        return {
            hasDatabase: true,
            storageError: err instanceof Error ? err.message : 'Unable to read authority database',
            meta: null,
            wallet: null,
            operations: [],
            rounds: [],
            finals: [],
        }
    } finally {
        if (db && typeof db.close === 'function') {
            try {
                db.close()
            } catch {
                /* ignore */
            }
        }
    }
}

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
