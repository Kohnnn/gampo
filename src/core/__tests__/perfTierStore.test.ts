import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readStorage } from '../../utils/storage.js'
import {
  PERF_TIER_MODES,
  PERF_TIER_STORAGE_KEY,
  detectRecommendedPerfTier,
  getPerfProfile,
  markPwaInstalled,
  perfTierStore,
  resolvePerfProfile,
  setDeferredInstallPrompt,
  setPerfTierMode,
  triggerPwaInstall,
  usePerfTierStore,
  type BeforeInstallPromptEvent,
} from '../perfTierStore'

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, String(value))
    },
  }
}

interface MockEnvOptions {
  reducedMotion?: boolean
  standalone?: boolean
  deviceMemory?: number
  hardwareConcurrency?: number
  innerWidth?: number
}

function stubDeviceEnv(opts: MockEnvOptions = {}) {
  const {
    reducedMotion = false,
    standalone = false,
    deviceMemory = 8,
    hardwareConcurrency = 8,
    innerWidth = 1440,
  } = opts

  vi.stubGlobal('window', {
    innerWidth,
    matchMedia: vi.fn((query: string) => ({
      matches:
        query === '(prefers-reduced-motion: reduce)'
          ? reducedMotion
          : query === '(display-mode: standalone)'
            ? standalone
            : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })

  const nav: Record<string, unknown> = {
    hardwareConcurrency,
  }
  if (deviceMemory !== undefined) {
    nav.deviceMemory = deviceMemory
  }
  vi.stubGlobal('navigator', nav)
}

describe('core/perfTierStore', () => {
  beforeEach(() => {
    const mem = createMemoryStorage()
    vi.stubGlobal('localStorage', mem)
    stubDeviceEnv()
    perfTierStore.setState({
      mode: 'auto',
      deferredInstallPrompt: null,
      canInstallPwa: false,
      pwaInstalled: false,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('exposes the 4 tier options and defaults to auto', () => {
    expect(PERF_TIER_STORAGE_KEY).toBe('gampo_v2_perf_tier_v1')
    expect(PERF_TIER_MODES.map((m) => m.id)).toEqual(['auto', 'ultra', 'balanced', 'lite'])
    expect(usePerfTierStore.getState().mode).toBe('auto')
  })

  describe('detectRecommendedPerfTier() auto-detection heuristics', () => {
    it('returns ultra for high-spec desktop without reduced motion', () => {
      stubDeviceEnv({
        reducedMotion: false,
        deviceMemory: 8,
        hardwareConcurrency: 8,
        innerWidth: 1440,
      })
      expect(detectRecommendedPerfTier()).toBe('ultra')
    })

    it('returns lite when prefers-reduced-motion: reduce is active', () => {
      stubDeviceEnv({
        reducedMotion: true,
        deviceMemory: 16,
        hardwareConcurrency: 16,
        innerWidth: 1920,
      })
      expect(detectRecommendedPerfTier()).toBe('lite')
    })

    it('maps deviceMemory <= 4 to lite and <= 6 to balanced', () => {
      stubDeviceEnv({ deviceMemory: 4, hardwareConcurrency: 8, innerWidth: 1440 })
      expect(detectRecommendedPerfTier()).toBe('lite')

      stubDeviceEnv({ deviceMemory: 6, hardwareConcurrency: 8, innerWidth: 1440 })
      expect(detectRecommendedPerfTier()).toBe('balanced')
    })

    it('maps hardwareConcurrency <= 4 to lite and <= 6 to balanced', () => {
      stubDeviceEnv({ deviceMemory: 8, hardwareConcurrency: 4, innerWidth: 1440 })
      expect(detectRecommendedPerfTier()).toBe('lite')

      stubDeviceEnv({ deviceMemory: 8, hardwareConcurrency: 6, innerWidth: 1440 })
      expect(detectRecommendedPerfTier()).toBe('balanced')
    })

    it('maps narrow mobile viewports (innerWidth <= 480) to balanced unless low-RAM forces lite', () => {
      stubDeviceEnv({ deviceMemory: 8, hardwareConcurrency: 8, innerWidth: 390 })
      expect(detectRecommendedPerfTier()).toBe('balanced')

      stubDeviceEnv({ deviceMemory: 4, hardwareConcurrency: 8, innerWidth: 390 })
      expect(detectRecommendedPerfTier()).toBe('lite')
    })
  })

  describe('resolvePerfProfile() for all 4 modes', () => {
    it('resolves ultra preset exactly', () => {
      expect(resolvePerfProfile('ultra')).toEqual({
        mode: 'ultra',
        resolvedTier: 'ultra',
        maxDpr: 2,
        targetFps: 60,
        idleFps: 30,
        enableBlurFilters: true,
        particleScale: 1,
        compactMobileMascot: false,
        enableHaptics: true,
      })
    })

    it('resolves balanced preset exactly', () => {
      expect(resolvePerfProfile('balanced')).toEqual({
        mode: 'balanced',
        resolvedTier: 'balanced',
        maxDpr: 1.5,
        targetFps: 60,
        idleFps: 24,
        enableBlurFilters: false,
        particleScale: 0.65,
        compactMobileMascot: true,
        enableHaptics: true,
      })
    })

    it('resolves lite preset exactly', () => {
      expect(resolvePerfProfile('lite')).toEqual({
        mode: 'lite',
        resolvedTier: 'lite',
        maxDpr: 1.25,
        targetFps: 45,
        idleFps: 15,
        enableBlurFilters: false,
        particleScale: 0.35,
        compactMobileMascot: true,
        enableHaptics: true,
      })
    })

    it('resolves auto mode using live hardware heuristics', () => {
      stubDeviceEnv({ deviceMemory: 8, hardwareConcurrency: 8, innerWidth: 412 })
      expect(resolvePerfProfile('auto')).toEqual({
        mode: 'auto',
        resolvedTier: 'balanced',
        maxDpr: 1.5,
        targetFps: 60,
        idleFps: 24,
        enableBlurFilters: false,
        particleScale: 0.65,
        compactMobileMascot: true,
        enableHaptics: true,
      })

      stubDeviceEnv({ reducedMotion: true, deviceMemory: 16, hardwareConcurrency: 12, innerWidth: 1440 })
      expect(resolvePerfProfile('auto')).toEqual({
        mode: 'auto',
        resolvedTier: 'lite',
        maxDpr: 1.25,
        targetFps: 45,
        idleFps: 15,
        enableBlurFilters: false,
        particleScale: 0.35,
        compactMobileMascot: true,
        enableHaptics: true,
      })
    })
  })

  describe('persistence safety and store API', () => {
    it('persists selected mode via sanctioned storage wrapper and ignores invalid modes', () => {
      setPerfTierMode('balanced')
      expect(getPerfProfile().mode).toBe('balanced')
      expect(getPerfProfile().resolvedTier).toBe('balanced')
      expect(readStorage(PERF_TIER_STORAGE_KEY, null)).toBe('balanced')

      setPerfTierMode('lite')
      expect(readStorage(PERF_TIER_STORAGE_KEY, null)).toBe('lite')

      // Invalid values must be safely ignored without throwing or mutating state
      setPerfTierMode('turbo-invalid' as never)
      expect(usePerfTierStore.getState().mode).toBe('lite')
      expect(readStorage(PERF_TIER_STORAGE_KEY, null)).toBe('lite')
    })

    it('survives unavailable or throwing localStorage gracefully', () => {
      vi.stubGlobal('localStorage', {
        getItem() {
          throw new Error('storage disabled')
        },
        setItem() {
          throw new Error('quota exceeded')
        },
      })

      expect(() => setPerfTierMode('ultra')).not.toThrow()
      expect(getPerfProfile().resolvedTier).toBe('ultra')
    })

    it('tracks deferred PWA install prompt and consumes it via triggerPwaInstall()', async () => {
      expect(usePerfTierStore.getState().canInstallPwa).toBe(false)
      expect(await triggerPwaInstall()).toBe('unavailable')

      const promptFn = vi.fn().mockResolvedValue(undefined)
      const mockEvent = {
        preventDefault: vi.fn(),
        prompt: promptFn,
        userChoice: Promise.resolve({ outcome: 'accepted' as const }),
      } as unknown as BeforeInstallPromptEvent

      setDeferredInstallPrompt(mockEvent)
      expect(usePerfTierStore.getState().canInstallPwa).toBe(true)
      expect(usePerfTierStore.getState().deferredInstallPrompt).toBe(mockEvent)

      const result = await triggerPwaInstall()
      expect(result).toBe('accepted')
      expect(promptFn).toHaveBeenCalledTimes(1)
      expect(usePerfTierStore.getState().canInstallPwa).toBe(false)
      expect(usePerfTierStore.getState().deferredInstallPrompt).toBeNull()
      expect(usePerfTierStore.getState().pwaInstalled).toBe(true)

      // Subsequent prompt events after installation do not re-enable install CTA
      markPwaInstalled()
      setDeferredInstallPrompt(mockEvent)
      expect(usePerfTierStore.getState().canInstallPwa).toBe(false)
    })
  })
})
