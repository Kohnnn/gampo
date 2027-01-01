export declare const STORAGE_PREFIX: string

export declare function readStorage<T>(key: string, fallback: T): T
export declare function readStorage<T = unknown>(key: string): T | null
export declare function writeStorage<T>(key: string, value: T): boolean
export declare function updateStorage<T>(
  key: string,
  updater: T | ((current: T) => T),
  fallback: T,
): T
export declare function removeStorage(key: string): boolean
export declare function clearStorage(prefix?: string): boolean

export declare const readJson: typeof readStorage
export declare const writeJson: typeof writeStorage
export declare const removeKey: typeof removeStorage
