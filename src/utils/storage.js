/**
 * The single persistence boundary for the V2 client.
 *
 * Every caller stores JSON through this module. Browser privacy modes, disabled
 * storage, malformed values, and quota failures are treated as recoverable so a
 * practice session can continue in memory.
 */

export const STORAGE_PREFIX = 'gampo_'

function getStorage() {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage
    } catch {
        return null
    }
}

/** Read and decode a JSON value, returning the fallback for unavailable or bad data. */
export function readStorage(key, fallback = null) {
    const store = getStorage()
    if (!store) return fallback
    try {
        const raw = store.getItem(key)
        if (raw == null || raw === '') return fallback
        return JSON.parse(raw)
    } catch {
        return fallback
    }
}

/** Encode and persist a JSON value. Returns false when storage is unavailable or full. */
export function writeStorage(key, value) {
    const store = getStorage()
    if (!store) return false
    try {
        const encoded = JSON.stringify(value)
        if (encoded === undefined) return false
        store.setItem(key, encoded)
        return true
    } catch {
        return false
    }
}

/** Read, transform, and persist a JSON value in one helper call. */
export function updateStorage(key, updater, fallback = null) {
    const current = readStorage(key, fallback)
    const next = typeof updater === 'function' ? updater(current) : updater
    writeStorage(key, next)
    return next
}

/** Remove one persisted key. */
export function removeStorage(key) {
    const store = getStorage()
    if (!store) return false
    try {
        store.removeItem(key)
        return true
    } catch {
        return false
    }
}

/** Remove all persisted keys belonging to this app. */
export function clearStorage(prefix = STORAGE_PREFIX) {
    const store = getStorage()
    if (!store) return false
    try {
        const keys = []
        for (let index = 0; index < store.length; index += 1) {
            const key = store.key(index)
            if (key && key.startsWith(prefix)) keys.push(key)
        }
        for (const key of keys) store.removeItem(key)
        return true
    } catch {
        return false
    }
}

// Small compatibility aliases for modules that use the older naming convention.
export const readJson = readStorage
export const writeJson = writeStorage
export const removeKey = removeStorage
