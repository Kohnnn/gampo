/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { simulateCelestialBonusRound } from '../../games/slots/CelestialPrincessGame'
import { simulateMoonlightBonusRound } from '../../games/slots/MoonlightTrinityGame'

const ROUNDS = 200
const STAKE = 10

describe('Standalone Anime Slots — Strict Feature-Buy Bonus Calibration', () => {
  it('calibrates Celestial Princess 200-round Strict Feature Buy within [0.45, 1.15] with 0 maxWin breaches', () => {
    let totalCost = 0
    let totalPayout = 0
    let maxWinBreaches = 0
    let peakMult = 0

    for (let i = 0; i < ROUNDS; i += 1) {
      const res = simulateCelestialBonusRound(STAKE, 'strict', 'standard')
      totalCost += res.costGc
      totalPayout += res.payoutGc
      if (res.winMult > res.maxWinMult + 1e-6) {
        maxWinBreaches += 1
      }
      if (res.winMult > peakMult) {
        peakMult = res.winMult
      }
    }

    const avgReturnRatio = totalPayout / totalCost
    console.info(
      `[Calibration] Celestial Princess (200 Strict Feature Buys): avgReturnRatio=${avgReturnRatio.toFixed(4)}, peakMult=${peakMult.toFixed(2)}x, maxWinBreaches=${maxWinBreaches}`,
    )

    expect(maxWinBreaches).toBe(0)
    expect(avgReturnRatio).toBeGreaterThanOrEqual(0.45)
    expect(avgReturnRatio).toBeLessThanOrEqual(1.15)
  })

  it('calibrates Moonlight Trinity 200-round Strict Feature Buy within [0.45, 1.15] with 0 maxWin breaches', () => {
    const heroines = ['ruby', 'sapphire', 'amethyst'] as const
    let totalCost = 0
    let totalPayout = 0
    let maxWinBreaches = 0
    let peakMult = 0

    for (let i = 0; i < ROUNDS; i += 1) {
      const heroine = heroines[i % heroines.length]
      const res = simulateMoonlightBonusRound(STAKE, 'strict', heroine, 'standard')
      totalCost += res.costGc
      totalPayout += res.payoutGc
      if (res.winMult > res.maxWinMult + 1e-6) {
        maxWinBreaches += 1
      }
      if (res.winMult > peakMult) {
        peakMult = res.winMult
      }
    }

    const avgReturnRatio = totalPayout / totalCost
    console.info(
      `[Calibration] Moonlight Trinity (200 Strict Feature Buys): avgReturnRatio=${avgReturnRatio.toFixed(4)}, peakMult=${peakMult.toFixed(2)}x, maxWinBreaches=${maxWinBreaches}`,
    )

    expect(maxWinBreaches).toBe(0)
    expect(avgReturnRatio).toBeGreaterThanOrEqual(0.45)
    expect(avgReturnRatio).toBeLessThanOrEqual(1.15)
  })

  it('confirms TomeOfLifeGame.tsx has zero legacy ?v=293 asset query strings and enforces strict maxWin hard-clamping across all 4 legacy standalone slots', () => {
    const tomeSrc = readFileSync(
      resolve(process.cwd(), 'src/games/slots/TomeOfLifeGame.tsx'),
      'utf8',
    )
    expect(tomeSrc).not.toContain('?v=293')
    expect(tomeSrc).toContain('?v=2110')
    expect(tomeSrc).toContain('clampBonusPayout')
    expect(tomeSrc).toContain('parseSlotMaxWin')

    const slotsSrc = readFileSync(
      resolve(process.cwd(), 'src/games/slots/SlotsGame.tsx'),
      'utf8',
    )
    expect(slotsSrc).toContain('clampBonusPayout')
    expect(slotsSrc).toContain('parseSlotMaxWin')

    const celestialSrc = readFileSync(
      resolve(process.cwd(), 'src/games/slots/CelestialPrincessGame.tsx'),
      'utf8',
    )
    expect(celestialSrc).toContain('MAX_WIN_MULT')
    expect(celestialSrc).toContain('Math.min(maxCapGc, round2(triggerWinGc))')

    const moonlightSrc = readFileSync(
      resolve(process.cwd(), 'src/games/slots/MoonlightTrinityGame.tsx'),
      'utf8',
    )
    expect(moonlightSrc).toContain('MAX_WIN_MULT')
    expect(moonlightSrc).toContain('Math.min(maxCapGc, round2(trigger.preBonusWonGc))')
  })
})
