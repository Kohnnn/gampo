import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'

export type PerfTierMode = 'auto' | 'ultra' | 'balanced' | 'lite'
export type ResolvedPerfTier = 'ultra' | 'balanced' | 'lite'

export interface PerfProfile {
  mode: PerfTierMode
  resolvedTier: ResolvedPerfTier
  maxDpr: number
  targetFps: number
  idleFps: number
  enableBlurFilters: boolean
  particleScale: number
  compactMobileMascot: boolean
  enableHaptics: boolean
}

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

export interface PerfTierModeOption {
  id: PerfTierMode
  label: string
  shortLabel: string
  subtitle: string
  accentHex: string
}

export const PERF_TIER_STORAGE_KEY = 'gampo_v2_perf_tier_v1'

export const PERF_TIER_PRESETS: Readonly<
  Record<ResolvedPerfTier, Omit<PerfProfile, 'mode' | 'resolvedTier'>>
> = {
  ultra: {
    maxDpr: 2,
    targetFps: 60,
    idleFps: 30,
    enableBlurFilters: true,
    particleScale: 1,
    compactMobileMascot: false,
    enableHaptics: true,
  },
  balanced: {
    maxDpr: 1.5,
    targetFps: 60,
    idleFps: 24,
    enableBlurFilters: false,
    particleScale: 0.65,
    compactMobileMascot: true,
    enableHaptics: true,
  },
  lite: {
    maxDpr: 1.25,
    targetFps: 45,
    idleFps: 15,
    enableBlurFilters: false,
    particleScale: 0.35,
    compactMobileMascot: true,
    enableHaptics: true,
  },
} as const

export const PERF_TIER_MODES: readonly PerfTierModeOption[] = [
  {
    id: 'auto',
    label: 'Auto · Smart',
    shortLabel: 'Auto',
    subtitle: 'Matches device RAM, CPU cores, viewport width, and motion preference automatically.',
    accentHex: '#a78bfa',
  },
  {
    id: 'ultra',
    label: 'Ultra · Crisp',
    shortLabel: 'Ultra',
    subtitle: 'Full 2× DPR clarity, 60 FPS pacing, blur shaders, and 100% particle density.',
    accentHex: '#00e701',
  },
  {
    id: 'balanced',
    label: 'Balanced · Smooth',
    shortLabel: 'Balanced',
    subtitle: '1.5× DPR cap, 60 FPS active pacing, compact mobile mascot, and zero blur overhead.',
    accentHex: '#38bdf8',
  },
  {
    id: 'lite',
    label: 'Lite · Battery',
    shortLabel: 'Lite',
    subtitle: '1.25× DPR cap, 45 FPS pacing, compact mobile mascot, and 35% particle budget.',
    accentHex: '#f5c451',
  },
] as const

export function isPerfTierMode(value: unknown): value is PerfTierMode {
  return value === 'auto' || value === 'ultra' || value === 'balanced' || value === 'lite'
}

function loadInitialPerfTierMode(): PerfTierMode {
  const stored = readStorage<unknown>(PERF_TIER_STORAGE_KEY, 'auto')
  return isPerfTierMode(stored) ? stored : 'auto'
}

export function isPwaStandalone(): boolean {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(display-mode: standalone)').matches) {
        return true
      }
    } catch {
      // Safe no-op on partial matchMedia implementations.
    }
  }
  if (typeof navigator !== 'undefined') {
    const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone
    if (iosStandalone === true) return true
  }
  return false
}

export function detectRecommendedPerfTier(): ResolvedPerfTier {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return 'lite'
      }
    } catch {
      // Safe no-op on partial matchMedia implementations.
    }
  }

  let deviceMemory: number | undefined
  let hardwareConcurrency: number | undefined

  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & { deviceMemory?: number }
    if (typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory) && nav.deviceMemory > 0) {
      deviceMemory = nav.deviceMemory
    }
    if (
      typeof nav.hardwareConcurrency === 'number' &&
      Number.isFinite(nav.hardwareConcurrency) &&
      nav.hardwareConcurrency > 0
    ) {
      hardwareConcurrency = nav.hardwareConcurrency
    }
  }

  if (deviceMemory !== undefined && deviceMemory <= 4) {
    return 'lite'
  }
  if (hardwareConcurrency !== undefined && hardwareConcurrency <= 4) {
    return 'lite'
  }

  if (deviceMemory !== undefined && deviceMemory <= 6) {
    return 'balanced'
  }
  if (hardwareConcurrency !== undefined && hardwareConcurrency <= 6) {
    return 'balanced'
  }

  if (
    typeof window !== 'undefined' &&
    typeof window.innerWidth === 'number' &&
    Number.isFinite(window.innerWidth) &&
    window.innerWidth > 0 &&
    window.innerWidth <= 480
  ) {
    return 'balanced'
  }

  return 'ultra'
}

export function resolvePerfProfile(mode: PerfTierMode = 'auto'): PerfProfile {
  const safeMode: PerfTierMode = isPerfTierMode(mode) ? mode : 'auto'
  const resolvedTier: ResolvedPerfTier =
    safeMode === 'auto' ? detectRecommendedPerfTier() : safeMode
  const preset = PERF_TIER_PRESETS[resolvedTier]
  return {
    mode: safeMode,
    resolvedTier,
    ...preset,
  }
}

export interface PerfTierState {
  mode: PerfTierMode
  deferredInstallPrompt: BeforeInstallPromptEvent | null
  canInstallPwa: boolean
  pwaInstalled: boolean
  setMode: (mode: PerfTierMode) => void
  setDeferredInstallPrompt: (event: BeforeInstallPromptEvent | null) => void
  markPwaInstalled: () => void
  triggerPwaInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>
}

export const perfTierStore = create<PerfTierState>((set, get) => ({
  mode: loadInitialPerfTierMode(),
  deferredInstallPrompt: null,
  canInstallPwa: false,
  pwaInstalled: isPwaStandalone(),

  setMode(mode) {
    if (!isPerfTierMode(mode)) return
    set({ mode })
    writeStorage(PERF_TIER_STORAGE_KEY, mode)
  },

  setDeferredInstallPrompt(event) {
    const installed = get().pwaInstalled
    set({
      deferredInstallPrompt: event,
      canInstallPwa: Boolean(event) && !installed,
    })
  },

  markPwaInstalled() {
    set({
      deferredInstallPrompt: null,
      canInstallPwa: false,
      pwaInstalled: true,
    })
  },

  async triggerPwaInstall() {
    const promptEvent = get().deferredInstallPrompt
    if (!promptEvent) {
      return 'unavailable'
    }
    try {
      await promptEvent.prompt()
      const choice = await promptEvent.userChoice
      const accepted = choice?.outcome === 'accepted'
      set({
        deferredInstallPrompt: null,
        canInstallPwa: false,
        pwaInstalled: accepted ? true : get().pwaInstalled,
      })
      return accepted ? 'accepted' : 'dismissed'
    } catch {
      set({
        deferredInstallPrompt: null,
        canInstallPwa: false,
      })
      return 'unavailable'
    }
  },
}))

perfTierStore.subscribe((state, prevState) => {
  if (state.mode !== prevState.mode) {
    writeStorage(PERF_TIER_STORAGE_KEY, state.mode)
  }
})

export const usePerfTierStore = perfTierStore

export function getPerfProfile(): PerfProfile {
  return resolvePerfProfile(perfTierStore.getState().mode)
}

export function setPerfTierMode(mode: PerfTierMode): void {
  perfTierStore.getState().setMode(mode)
}

export function setDeferredInstallPrompt(event: BeforeInstallPromptEvent | null): void {
  perfTierStore.getState().setDeferredInstallPrompt(event)
}

export function markPwaInstalled(): void {
  perfTierStore.getState().markPwaInstalled()
}

export function triggerPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  return perfTierStore.getState().triggerPwaInstall()
}
