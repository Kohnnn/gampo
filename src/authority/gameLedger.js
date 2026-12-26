// Authoritative IndexedDB ledger bridge for 56/57 fixed playable routes
// (all Originals, Table & Card Games, Poker sessions, Cases, Packs, and 21
// Slots URLs; Sportsbook remains on its V2 atomic localStorage contract).
// Opened lazily ONLY when recording a genuine settled round — never on page
// mount, never on Observatory read, and never on quarantined predecessor storage
// — so fresh or malformed profiles never instantiate the `gampo_authority` DB.

import { Authority } from './authority.js'
import { DB_NAME, EXIT_KINDS, txDone } from './idb.js'
import { SLOT_TEMPLATE_ROUTES } from '../data/slotRoutes.js'

export const AUTHORITY_MIGRATED_BASE_GAMES = Object.freeze([
    'blackjack',
    'roulette',
    'baccarat',
    'poker',
    'mines',
    'tower',
    'hilo',
    'dice',
    'crash',
    'plinko',
    'war',
    'rps',
    'videopoker',
    'sicbo',
    'chickencross',
    'coinflip',
    'color',
    'darts',
    'diamonds',
    'dino',
    'drill',
    'flip',
    'guess',
    'keno',
    'limbo',
    'lottery',
    'moles',
    'packs',
    'pump',
    'slide',
    'snakes',
    'tarot',
    'tomeoflife',
    'wheel',
    'cases',
    'slots',
])

export const AUTHORITY_MIGRATED_SLOT_TEMPLATES = Object.freeze(
    SLOT_TEMPLATE_ROUTES.map((route) => route.id)
)

export const AUTHORITY_MIGRATED_GAMES = Object.freeze([
    ...AUTHORITY_MIGRATED_BASE_GAMES,
    ...AUTHORITY_MIGRATED_SLOT_TEMPLATES,
])

export const AUTHORITY_MIGRATED_ROUTES = Object.freeze([
    ...AUTHORITY_MIGRATED_BASE_GAMES.map((id) => `/${id}`),
    ...SLOT_TEMPLATE_ROUTES.map((route) => route.path),
])

export const AUTHORITY_EXCLUDED_ROUTES = Object.freeze(['/sportsbook'])
export const AUTHORITY_TOTAL_PLAYABLE_ROUTES = 57

const MIGRATED_SET = new Set(AUTHORITY_MIGRATED_GAMES)

let authorityPromise = null
let writeQueue = Promise.resolve()

function round2(value) {
    return Math.round(value * 100) / 100
}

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

export function isAuthorityMigratedGame(gameId) {
    return typeof gameId === 'string' && MIGRATED_SET.has(gameId)
}

/**
 * Non-creating, strictly read-only snapshot of the `gampo_authority` IndexedDB
 * database for the Observatory UI. Checks `indexedDB.databases()` BEFORE
 * opening so fresh or malformed-predecessor profiles NEVER instantiate or
 * mutate `gampo_authority`.
 */
export async function readAuthoritySnapshot(idbFactory = globalThis.indexedDB) {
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
            writerSessionId: `gampo-${Date.now()}`,
        }).catch(() => {
            authorityPromise = null
            return null
        })
    }
    return authorityPromise
}

/**
 * Record a settled round for any migrated core game idempotently in the single
 * `gampo_authority` IndexedDB database. Writes are serialized through an
 * in-process queue so rapid multi-ball / auto settlements never race initial
 * wallet seeding or sequential transaction revisions.
 */
export function recordGameAuthorityFinal({
    gameId,
    roundId,
    label,
    stake,
    payout,
    balanceBeforeRound,
    selected,
    exitKind: explicitExitKind,
}) {
    if (!isAuthorityMigratedGame(gameId)) return Promise.resolve(null)
    if (typeof roundId !== 'string' || !roundId) return Promise.resolve(null)
    const safeStake = round2(Number(stake))
    const safePayout = round2(Number(payout))
    if (!Number.isFinite(safeStake) || safeStake < 0) return Promise.resolve(null)
    if (!Number.isFinite(safePayout) || safePayout < 0) return Promise.resolve(null)

    const task = writeQueue.then(async () => {
        const authority = await openSharedAuthority()
        if (!authority) return null

        try {
            const currentWallet = await authority.readWallet()
            const safeBefore = Number.isFinite(Number(balanceBeforeRound))
                ? round2(Number(balanceBeforeRound))
                : null
            if (currentWallet.revision === 0 && safeBefore !== null && safeBefore >= safeStake) {
                await authority.idb.readwrite(['wallet'], async (stores) => {
                    const existing = await stores.wallet.get('current')
                    if (!existing) {
                        await stores.wallet.put({
                            id: 'current',
                            balance: safeBefore,
                            revision: 0,
                        })
                    }
                })
            }

            const exitKind = typeof explicitExitKind === 'string' && EXIT_KINDS.includes(explicitExitKind)
                ? explicitExitKind
                : safePayout > safeStake
                    ? 'win'
                    : safePayout === safeStake
                        ? 'push'
                        : 'loss'

            const payloadSelected = selected && typeof selected === 'object' && !Array.isArray(selected)
                ? { ...selected, gameId }
                : { gameId }

            return await authority.settleRound(roundId, {
                exitKind,
                stake: safeStake,
                payout: safePayout,
                label: typeof label === 'string' && label ? label : gameId,
                selected: payloadSelected,
            })
        } catch {
            return null
        }
    })

    writeQueue = task.then(() => undefined, () => undefined)
    return task
}

export function resetGameAuthorityHandleForTests() {
    authorityPromise = null
    writeQueue = Promise.resolve()
}
