import { describe, expect, it } from 'vitest'
import {
  BIG_WIN_THRESHOLDS,
  CENTER_MAJOR_HOLD_MS,
  CENTER_STANDARD_HOLD_MS,
  SIDE_RIBBON_HOLD_MS,
  SIDE_RIBBON_RAMP_MS,
  classifyWinTier,
  getBigWinThreshold,
  getBigWinTiming,
  isMajorCelebrationHit,
  resolveBigWinPresentationMode,
} from '../bigWinThresholds'

describe('bigWinThresholds', () => {
  describe('getBigWinThreshold', () => {
    it('returns configured per-game thresholds for known slugs', () => {
      expect(getBigWinThreshold('blackjack')).toBe(2.4)
      expect(getBigWinThreshold('rps')).toBe(2.5)
      expect(getBigWinThreshold('war')).toBe(3)
      expect(getBigWinThreshold('casinowar')).toBe(3)
      expect(getBigWinThreshold('color')).toBe(3)
      expect(getBigWinThreshold('colorpick')).toBe(3)
      expect(getBigWinThreshold('lottery')).toBe(8)
      expect(getBigWinThreshold('sicbo')).toBe(8)
      expect(getBigWinThreshold('keno')).toBe(8)
      expect(getBigWinThreshold('videopoker')).toBe(9)
      expect(getBigWinThreshold('packs')).toBe(12)
      expect(getBigWinThreshold('darts')).toBe(12)
      expect(getBigWinThreshold('diamonds')).toBe(12)
      expect(getBigWinThreshold('cases')).toBe(12)
      expect(getBigWinThreshold('plinko')).toBe(15)
      expect(getBigWinThreshold('slots')).toBe(15)
    })

    it('normalizes casing and separators for known slugs', () => {
      expect(getBigWinThreshold('BLACKJACK')).toBe(2.4)
      expect(getBigWinThreshold('casino-war')).toBe(3)
      expect(getBigWinThreshold('video-poker')).toBe(9)
      expect(getBigWinThreshold('sic-bo')).toBe(8)
    })

    it('falls back to 5x for unknown or missing game slugs', () => {
      expect(getBigWinThreshold()).toBe(5)
      expect(getBigWinThreshold('')).toBe(5)
      expect(getBigWinThreshold('unknown-arena-game')).toBe(5)
      expect(BIG_WIN_THRESHOLDS.slots).toBe(15)
    })
  })

  describe('classifyWinTier', () => {
    it('returns null below 5x or for non-finite multipliers', () => {
      expect(classifyWinTier(-2)).toBeNull()
      expect(classifyWinTier(0)).toBeNull()
      expect(classifyWinTier(4.99)).toBeNull()
      expect(classifyWinTier(Number.NaN)).toBeNull()
      expect(classifyWinTier(Number.POSITIVE_INFINITY)).toBeNull()
    })

    it('classifies NICE tier at 5x through 14.99x with zero milestone drops', () => {
      const nice = classifyWinTier(5)
      expect(nice).not.toBeNull()
      expect(nice?.tier).toBe('nice')
      expect(nice?.minMultiplier).toBe(5)
      expect(nice?.bonusGcDrop).toBe(0)
      expect(nice?.bonusVipXp).toBe(0)
      expect(nice?.relicTitle).toBeNull()

      expect(classifyWinTier(14.99)?.tier).toBe('nice')
    })

    it('classifies BIG tier at 15x with 25 VIP XP and no relic drop', () => {
      const big = classifyWinTier(15)
      expect(big).not.toBeNull()
      expect(big?.tier).toBe('big')
      expect(big?.minMultiplier).toBe(15)
      expect(big?.bonusGcDrop).toBe(0)
      expect(big?.bonusVipXp).toBe(25)
      expect(big?.relicTitle).toBeNull()
    })

    it('classifies MEGA tier at 35x with 150 GC bonus, 150 VIP XP, and Golden Crown relic', () => {
      const mega = classifyWinTier(35)
      expect(mega).not.toBeNull()
      expect(mega?.tier).toBe('mega')
      expect(mega?.minMultiplier).toBe(35)
      expect(mega?.bonusGcDrop).toBe(150)
      expect(mega?.bonusVipXp).toBe(150)
      expect(mega?.relicTitle).toBe('Golden Crown')
    })

    it('classifies SUPER tier at 75x with 400 GC bonus, 450 VIP XP, and Emerald Nova relic', () => {
      const superTier = classifyWinTier(75)
      expect(superTier).not.toBeNull()
      expect(superTier?.tier).toBe('super')
      expect(superTier?.minMultiplier).toBe(75)
      expect(superTier?.bonusGcDrop).toBe(400)
      expect(superTier?.bonusVipXp).toBe(450)
      expect(superTier?.relicTitle).toBe('Emerald Nova')
    })

    it('classifies EPIC tier at 150x and 500x with 1000 GC bonus, 1200 VIP XP, and Imperial Sovereign relic', () => {
      for (const mult of [150, 500]) {
        const epic = classifyWinTier(mult)
        expect(epic).not.toBeNull()
        expect(epic?.tier).toBe('epic')
        expect(epic?.minMultiplier).toBe(150)
        expect(epic?.bonusGcDrop).toBe(1000)
        expect(epic?.bonusVipXp).toBe(1200)
        expect(epic?.relicTitle).toBe('Imperial Sovereign')
      }
    })
  })

  describe('resolveBigWinPresentationMode', () => {
    it('resolves auto mode from isMidGame', () => {
      expect(resolveBigWinPresentationMode('auto', true)).toBe('side-ribbon')
      expect(resolveBigWinPresentationMode(undefined, true)).toBe('side-ribbon')
      expect(resolveBigWinPresentationMode('auto', false)).toBe('center-modal')
      expect(resolveBigWinPresentationMode(undefined, false)).toBe('center-modal')
      expect(resolveBigWinPresentationMode()).toBe('center-modal')
    })

    it('honors explicit side-ribbon and center-modal overrides', () => {
      expect(resolveBigWinPresentationMode('side-ribbon', false)).toBe('side-ribbon')
      expect(resolveBigWinPresentationMode('center-modal', true)).toBe('center-modal')
    })
  })

  describe('isMajorCelebrationHit', () => {
    it('flags mega/super/epic and any 25x+ multiplier as major', () => {
      expect(isMajorCelebrationHit('nice', 10)).toBe(false)
      expect(isMajorCelebrationHit('big', 24.99)).toBe(false)
      expect(isMajorCelebrationHit('big', 25)).toBe(true)
      expect(isMajorCelebrationHit('mega', 35)).toBe(true)
      expect(isMajorCelebrationHit('super', 75)).toBe(true)
      expect(isMajorCelebrationHit('epic', 150)).toBe(true)
    })
  })

  describe('getBigWinTiming', () => {
    it('computes side-ribbon timing with 700ms ramp and 3800ms post-rollup hold', () => {
      const timing = getBigWinTiming({ tier: 'mega', multiplier: 50, mode: 'side-ribbon' })
      expect(timing.rampDurationMs).toBe(SIDE_RIBBON_RAMP_MS)
      expect(timing.holdDurationMs).toBe(SIDE_RIBBON_HOLD_MS)
      expect(timing.totalDurationMs).toBe(4500)
      expect(timing.requiresCollectCta).toBe(false)

      const turboRibbon = getBigWinTiming({
        tier: 'big',
        multiplier: 20,
        mode: 'side-ribbon',
        turbo: true,
      })
      expect(turboRibbon.rampDurationMs).toBe(350)
      expect(turboRibbon.holdDurationMs).toBe(SIDE_RIBBON_HOLD_MS)
    })

    it('computes center-modal post-rollup hold for nice and standard big hits (~5.3s-5.8s total)', () => {
      const nice = getBigWinTiming({ tier: 'nice', multiplier: 8, mode: 'center-modal' })
      expect(nice).toEqual({
        rampDurationMs: 1100,
        holdDurationMs: CENTER_STANDARD_HOLD_MS,
        totalDurationMs: 5300,
        requiresCollectCta: false,
      })

      const big = getBigWinTiming({ tier: 'big', multiplier: 20, mode: 'center-modal' })
      expect(big).toEqual({
        rampDurationMs: 1600,
        holdDurationMs: CENTER_STANDARD_HOLD_MS,
        totalDurationMs: 5800,
        requiresCollectCta: false,
      })
    })

    it('computes extended 8500ms post-rollup hold and Collect CTA for 25x+ and mega/super/epic hits', () => {
      const big25 = getBigWinTiming({ tier: 'big', multiplier: 25, mode: 'center-modal' })
      expect(big25.holdDurationMs).toBe(CENTER_MAJOR_HOLD_MS)
      expect(big25.requiresCollectCta).toBe(true)

      const mega = getBigWinTiming({ tier: 'mega', multiplier: 40, mode: 'center-modal' })
      expect(mega).toEqual({
        rampDurationMs: 2200,
        holdDurationMs: 8500,
        totalDurationMs: 10700,
        requiresCollectCta: true,
      })

      const superWin = getBigWinTiming({ tier: 'super', multiplier: 80, mode: 'center-modal' })
      expect(superWin).toEqual({
        rampDurationMs: 2700,
        holdDurationMs: 8500,
        totalDurationMs: 11200,
        requiresCollectCta: true,
      })

      const epic = getBigWinTiming({ tier: 'epic', multiplier: 200, mode: 'center-modal' })
      expect(epic).toEqual({
        rampDurationMs: 3200,
        holdDurationMs: 8500,
        totalDurationMs: 11700,
        requiresCollectCta: true,
      })
    })

    it('halves ramp duration in turbo mode, zeroes ramp on reduced motion, and respects explicit autoDismissMs', () => {
      expect(
        getBigWinTiming({ tier: 'epic', multiplier: 200, mode: 'center-modal', turbo: true })
          .rampDurationMs,
      ).toBe(1600)

      const reduced = getBigWinTiming({
        tier: 'mega',
        multiplier: 40,
        mode: 'center-modal',
        reducedMotion: true,
      })
      expect(reduced.rampDurationMs).toBe(0)
      expect(reduced.holdDurationMs).toBe(8500)
      expect(reduced.totalDurationMs).toBe(8500)

      const customHold = getBigWinTiming({
        tier: 'nice',
        multiplier: 6,
        mode: 'center-modal',
        autoDismissMs: 5000,
      })
      expect(customHold.holdDurationMs).toBe(5000)
      expect(customHold.totalDurationMs).toBe(6100)

      const clampedHold = getBigWinTiming({
        tier: 'nice',
        multiplier: 6,
        mode: 'center-modal',
        autoDismissMs: 50,
      })
      expect(clampedHold.holdDurationMs).toBe(250)
    })
  })
})
