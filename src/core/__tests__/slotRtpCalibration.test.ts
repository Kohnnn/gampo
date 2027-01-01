import { describe, expect, it, vi } from 'vitest'
import { rotateSeeds } from '../rng'
import { evaluateSlot, parseSlotMaxWin, spinSlot, type SlotGrid } from '../../engines/slot/slotMath'
import { SLOT_TEMPLATES, type SlotTemplateId } from '../../engines/slot/slotTemplates'

const CALIBRATION_SLOTS: readonly SlotTemplateId[] = [
  'wanted-revelation',
  'iron-fist',
  'gates-ascent',
  'vault-rush',
  'mansion-megaways',
  'gummy-drops',
]

function stubDeterministicCrypto() {
  const originalCrypto = globalThis.crypto
  vi.stubGlobal('crypto', {
    getRandomValues<T extends ArrayBufferView>(arr: T): T {
      const view = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)
      for (let i = 0; i < view.length; i += 1) {
        view[i] = ((i * 53 + 19) ^ (i * 11)) & 0xff
      }
      return arr
    },
  })
  return () => vi.stubGlobal('crypto', originalCrypto)
}

describe('core/slotRtpCalibration (v2.9.7 Strict casino math)', () => {
  it('defaults fresh oddsModeStore state to strict even when legacy lucky key exists', async () => {
    const map = new Map<string, string>([['gampo_v2_odds_mode', JSON.stringify('lucky')]])
    vi.stubGlobal('localStorage', {
      get length() {
        return map.size
      },
      clear() {
        map.clear()
      },
      getItem(k: string) {
        return map.has(k) ? map.get(k)! : null
      },
      key(i: number) {
        return Array.from(map.keys())[i] ?? null
      },
      removeItem(k: string) {
        map.delete(k)
      },
      setItem(k: string, v: string) {
        map.set(k, String(v))
      },
    })

    vi.resetModules()
    const freshStore = await import('../oddsModeStore')
    expect(freshStore.ODDS_MODE_STORAGE_KEY).toBe('gampo_v2_odds_mode_v2')
    expect(freshStore.getActiveOddsMode()).toBe('strict')
  })

  it('maintains authentic Strict base-game Monte Carlo RTP (0.25..1.05) across 1,500 spins on 6 flagship slots', () => {
    const restoreCrypto = stubDeterministicCrypto()
    const spinsPerSlot = 1500
    const stake = 10

    try {
      let totalRescuesAcrossFleet = 0
      for (const slotId of CALIBRATION_SLOTS) {
        rotateSeeds(`strict-rtp-calibration-${slotId}`)
        const template = SLOT_TEMPLATES[slotId]
        const maxWinCap = stake * parseSlotMaxWin(template.maxWin)

        let totalWagered = 0
        let totalReturned = 0
        let fourReelDuelCount = 0
        let secondChanceRescueCount = 0

        for (let i = 0; i < spinsPerSlot; i += 1) {
          const res = spinSlot(slotId, stake, { oddsMode: 'strict' })
          totalWagered += stake
          totalReturned += res.totalPayout
          expect(res.totalPayout).toBeLessThanOrEqual(maxWinCap)
          expect(Number.isFinite(res.totalPayout)).toBe(true)

          if (res.expandedWildReels.length >= 4) {
            fourReelDuelCount += 1
          }
          if (res.secondChanceRescue) {
            secondChanceRescueCount += 1
          }
        }

        totalRescuesAcrossFleet += secondChanceRescueCount
        const avgReturn = totalReturned / totalWagered
        expect(
          avgReturn,
          `${slotId} Strict base-game RTP (${(avgReturn * 100).toFixed(2)}%) out of authentic range [25%, 98%]`,
        ).toBeGreaterThanOrEqual(0.25)
        expect(
          avgReturn,
          `${slotId} Strict base-game RTP (${(avgReturn * 100).toFixed(2)}%) exceeded authentic casino ceiling (98%)`,
        ).toBeLessThanOrEqual(0.98)

        expect(
          secondChanceRescueCount / spinsPerSlot,
          `${slotId} Strict Second-Chance Rescue rate (${((secondChanceRescueCount / spinsPerSlot) * 100).toFixed(2)}%) must stay < 1%`,
        ).toBeLessThan(0.01)

        if (slotId === 'iron-fist' || slotId === 'wanted-revelation') {
          const fourReelRate = fourReelDuelCount / spinsPerSlot
          expect(
            fourReelRate,
            `${slotId} 4-reel simultaneous VS duel rate (${(fourReelRate * 100).toFixed(2)}%) must be < 1%`,
          ).toBeLessThan(0.01)
        }
      }

      const fleetRescueRate = totalRescuesAcrossFleet / (spinsPerSlot * CALIBRATION_SLOTS.length)
      expect(
        fleetRescueRate,
        `Fleet Strict Second-Chance Rescue rate (${(fleetRescueRate * 100).toFixed(2)}%) must stay < 0.25%`,
      ).toBeLessThan(0.0025)
    } finally {
      restoreCrypto()
    }
  })

  it('strictly enforces hard template.maxWin cap even on extreme stacked super rolls', () => {
    const restoreCrypto = stubDeterministicCrypto()
    try {
      for (const slotId of [...CALIBRATION_SLOTS, 'bars'] as const) {
        const template = SLOT_TEMPLATES[slotId]
        const wild = template.symbols.find((s) => s.kind === 'wild')!
        const hero = template.symbols.find((s) => s.id.endsWith('-hero'))!
        const stake = 10
        const maxWinCap = stake * parseSlotMaxWin(template.maxWin)

        const extremeGrid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
          Array.from({ length: template.rows }, () => (col === 0 ? hero.id : col % 2 === 1 ? wild.id : hero.id)),
        )

        const res = evaluateSlot(slotId, extremeGrid, stake, undefined, {
          oddsMode: 'lucky',
          freeSpin: true,
          featureTier: 'super',
          persistentMultiplier: 500,
          previousGlobalOrbMult: 500,
          koComboRound: 3,
        })

        expect(res.totalPayout).toBeLessThanOrEqual(maxWinCap)
        expect(res.totalPayout).toBeGreaterThan(0)
        expect(Number.isFinite(res.totalPayout)).toBe(true)
      }
    } finally {
      restoreCrypto()
    }
  })
})
