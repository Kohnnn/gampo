/// <reference types="node" />
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { rotateSeeds } from '../rng'
import { evaluateSlot, parseSlotMaxWin, spinSlot, type SlotGrid } from '../../engines/slot/slotMath'
import {
  SLOT_TEMPLATES,
  STANDALONE_SLOT_IDS,
  type SlotTemplateId,
} from '../../engines/slot/slotTemplates'

const PUBLIC_DIR = resolve(process.cwd(), 'public')
const ALL_SLOT_IDS: readonly SlotTemplateId[] = [...STANDALONE_SLOT_IDS, 'tome-of-life']

const FLAGSHIP_MASCOT_WIN_ASSETS: ReadonlyArray<[SlotTemplateId, string]> = [
  ['miko-spirit', '/assets/games/slots/mascots/miko-spirit-win.webp'],
  ['gates-ascent', '/assets/games/slots/mascots/gates-ascent-win.webp'],
  ['ghostblade-strike', '/assets/games/slots/mascots/ghostblade-strike-win.webp'],
  ['iron-fist', '/assets/games/slots/mascots/iron-fist-win.webp'],
  ['storm-banner', '/assets/games/slots/mascots/storm-banner-win.webp'],
  ['wanted-revelation', '/assets/games/slots/mascots/wanted-revelation-win.webp'],
  ['gummy-drops', '/assets/games/slots/mascots/gummy-drops-win.webp'],
  ['phoenix-megaways', '/assets/games/slots/mascots/phoenix-megaways-win.webp'],
  ['blue-samurai', '/assets/games/slots/mascots/blue-samurai-win.webp'],
  ['vault-rush', '/assets/games/slots/mascots/vault-rush-win.webp'],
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

describe('core/slotRtpCalibration (Strict commercial casino math across all 21 slots)', () => {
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

  it('wires all 10 flagship mascotWinAsset paths cleanly in SLOT_TEMPLATES and verifies files exist on disk', () => {
    for (const [slotId, expectedAsset] of FLAGSHIP_MASCOT_WIN_ASSETS) {
      expect(SLOT_TEMPLATES[slotId].mascotWinAsset).toBe(expectedAsset)
      const diskPath = resolve(PUBLIC_DIR, expectedAsset.replace(/^\//, ''))
      expect(existsSync(diskPath), `Missing mascotWinAsset on disk for ${slotId}: ${expectedAsset}`).toBe(true)
    }
  })

  it('maintains authentic Strict base-game Monte Carlo RTP [0.45..0.82] and Hit Rate [0.15..0.40] across ALL 21 slots', () => {
    const restoreCrypto = stubDeterministicCrypto()
    const spinsPerSlot = 1500
    const stake = 10

    try {
      let totalRescuesAcrossFleet = 0
      let fleetWagered = 0
      let fleetReturned = 0

      for (const slotId of ALL_SLOT_IDS) {
        rotateSeeds(`strict-rtp-calibration-${slotId}`)
        const template = SLOT_TEMPLATES[slotId]
        const maxWinCap = stake * parseSlotMaxWin(template.maxWin)

        let totalWagered = 0
        let totalReturned = 0
        let hitCount = 0
        let fourReelDuelCount = 0
        let secondChanceRescueCount = 0

        for (let i = 0; i < spinsPerSlot; i += 1) {
          const res = spinSlot(slotId, stake, { oddsMode: 'strict' })
          totalWagered += stake
          totalReturned += res.totalPayout
          if (res.totalPayout > 0) hitCount += 1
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
        fleetWagered += totalWagered
        fleetReturned += totalReturned

        const avgReturn = totalReturned / totalWagered
        const hitRate = hitCount / spinsPerSlot

        expect(
          avgReturn,
          `${slotId} Strict base-game RTP (${(avgReturn * 100).toFixed(2)}%) below calibrated floor (45%)`,
        ).toBeGreaterThanOrEqual(0.45)
        expect(
          avgReturn,
          `${slotId} Strict base-game RTP (${(avgReturn * 100).toFixed(2)}%) exceeded calibrated ceiling (82%)`,
        ).toBeLessThanOrEqual(0.82)

        expect(
          hitRate,
          `${slotId} Strict base-game Hit Rate (${(hitRate * 100).toFixed(2)}%) below disciplined floor (15%)`,
        ).toBeGreaterThanOrEqual(0.15)
        expect(
          hitRate,
          `${slotId} Strict base-game Hit Rate (${(hitRate * 100).toFixed(2)}%) exceeded disciplined ceiling (40%)`,
        ).toBeLessThanOrEqual(0.4)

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

      const fleetAvgBaseRtp = fleetReturned / fleetWagered
      expect(
        fleetAvgBaseRtp,
        `Fleet Strict base-game average RTP (${(fleetAvgBaseRtp * 100).toFixed(2)}%) out of [56%, 70%] target`,
      ).toBeGreaterThanOrEqual(0.56)
      expect(
        fleetAvgBaseRtp,
        `Fleet Strict base-game average RTP (${(fleetAvgBaseRtp * 100).toFixed(2)}%) out of [56%, 70%] target`,
      ).toBeLessThanOrEqual(0.7)

      const fleetRescueRate = totalRescuesAcrossFleet / (spinsPerSlot * ALL_SLOT_IDS.length)
      expect(
        fleetRescueRate,
        `Fleet Strict Second-Chance Rescue rate (${(fleetRescueRate * 100).toFixed(2)}%) must stay < 0.25%`,
      ).toBeLessThan(0.0025)
    } finally {
      restoreCrypto()
    }
  }, 15_000)

  it('strictly enforces hard template.maxWin cap even on extreme stacked super rolls across all 21 slots', () => {
    const restoreCrypto = stubDeterministicCrypto()
    try {
      for (const slotId of ALL_SLOT_IDS) {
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
