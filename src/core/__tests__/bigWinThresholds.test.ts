import { describe, expect, it } from 'vitest'
import {
  BIG_WIN_THRESHOLDS,
  classifyWinTier,
  getBigWinThreshold,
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
})
