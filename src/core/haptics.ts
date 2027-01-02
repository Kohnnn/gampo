import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { walletStore } from './walletStore'

export const HAPTICS_STORAGE_KEY = 'gampo_v2_haptics'

export type HapticPattern =
    | 'tap'
    | 'spinKick'
    | 'reelStop'
    | 'slamStop'
    | 'cascade'
    | 'scatter'
    | 'teasePulse'
    | 'win'
    | 'bigWin'
    | 'mineBoom'
    | 'allIn'
    | 'cashout'

export const HAPTIC_PATTERNS: Readonly<Record<HapticPattern, number | readonly number[]>> = {
    tap: 10,
    spinKick: 12,
    reelStop: 14,
    slamStop: 26,
    cascade: 18,
    scatter: [22, 40, 32],
    teasePulse: [18, 85, 22, 65, 30],
    win: [24, 30, 36],
    bigWin: [35, 25, 55, 25, 85, 35, 130],
    mineBoom: [110, 35, 170],
    allIn: [30, 25, 55],
    cashout: [18, 22, 28],
}

type PersistedHapticsPrefs = {
    enabled?: boolean
}

function loadInitialHapticsEnabled(): boolean {
    const stored = readStorage<PersistedHapticsPrefs | null>(HAPTICS_STORAGE_KEY, null)
    if (stored && typeof stored === 'object' && typeof stored.enabled === 'boolean') {
        return stored.enabled
    }
    return true
}

export interface HapticsState {
    enabled: boolean
    setEnabled: (enabled: boolean) => void
    toggle: () => void
}

export const useHapticsStore = create<HapticsState>((set, get) => ({
    enabled: loadInitialHapticsEnabled(),
    setEnabled(enabled: boolean) {
        const next = Boolean(enabled)
        set({ enabled: next })
        writeStorage(HAPTICS_STORAGE_KEY, { enabled: next })
    },
    toggle() {
        const next = !get().enabled
        set({ enabled: next })
        writeStorage(HAPTICS_STORAGE_KEY, { enabled: next })
    },
}))

export const hapticsStore = useHapticsStore

export function isHapticsSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
}

export function isReducedMotionActive(): boolean {
    if (walletStore.getState().reducedMotion) return true
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        try {
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                return true
            }
        } catch {
            // Safe no-op on partial matchMedia implementations.
        }
    }
    return false
}

export function triggerHaptic(pattern: HapticPattern): boolean {
    if (!useHapticsStore.getState().enabled) return false
    if (isReducedMotionActive()) return false
    if (!isHapticsSupported()) return false

    const spec = HAPTIC_PATTERNS[pattern]
    if (spec === undefined) return false

    try {
        const payload = typeof spec === 'number' ? spec : [...spec]
        const result = navigator.vibrate(payload)
        return result !== false
    } catch {
        // Tactile haptics are strictly optional; never disrupt gameplay.
        return false
    }
}

export function cancelHaptic(): void {
    if (!isHapticsSupported()) return
    try {
        navigator.vibrate(0)
    } catch {
        // Safe no-op on restricted browsers.
    }
}

export const haptics = {
    patterns: HAPTIC_PATTERNS,
    trigger: triggerHaptic,
    cancel: cancelHaptic,
    isSupported: isHapticsSupported,
    isEnabled: () => useHapticsStore.getState().enabled,
    setEnabled: (enabled: boolean) => useHapticsStore.getState().setEnabled(enabled),
    toggle: () => useHapticsStore.getState().toggle(),
    tap: () => triggerHaptic('tap'),
    spinKick: () => triggerHaptic('spinKick'),
    reelStop: () => triggerHaptic('reelStop'),
    slamStop: () => triggerHaptic('slamStop'),
    cascade: () => triggerHaptic('cascade'),
    scatter: () => triggerHaptic('scatter'),
    teasePulse: () => triggerHaptic('teasePulse'),
    win: () => triggerHaptic('win'),
    bigWin: () => triggerHaptic('bigWin'),
    mineBoom: () => triggerHaptic('mineBoom'),
    allIn: () => triggerHaptic('allIn'),
    cashout: () => triggerHaptic('cashout'),
}
