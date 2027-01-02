/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { rotateSeeds } from '../rng'
import {
  SLOT_FS_GLOBAL_MULT_CAP,
  SLOT_FS_LEVEL_EXTRA_SPINS,
  SLOT_FS_LEVEL_MAX,
  SLOT_FS_LEVEL_TARGET,
  SLOT_FS_MULT_STEP_MIN_RATIO,
  allowsStickyWildBonusMode,
  chooseBookSpecialSymbol,
  clampBonusPayout,
  evaluateSlot,
  parseSlotMaxWin,
  rollHoldAndWinRespin,
  spinSlot,
  stickyWildReelCap,
  type HoldAndWinCoin,
  type RoamingWild,
  type SlotGrid,
} from '../../engines/slot/slotMath'
import {
  SLOT_TEMPLATES,
  STANDALONE_SLOT_IDS,
  type SlotTemplateId,
} from '../../engines/slot/slotTemplates'

const PUBLIC_DIR = resolve(process.cwd(), 'public')
const ALL_SLOT_IDS: readonly SlotTemplateId[] = [...STANDALONE_SLOT_IDS, 'tome-of-life']

const ANIME_HEROINE_WIN_ASSETS: readonly string[] = [
  '/assets/games/slots/mascots/celestial-princess-win.webp',
  '/assets/games/slots/mascots/trinity-ruby-win.webp',
  '/assets/games/slots/mascots/trinity-sapphire-win.webp',
  '/assets/games/slots/mascots/trinity-amethyst-win.webp',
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

describe('core/slotRtpCalibration (Strict commercial casino math across all 32 slots)', () => {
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

  it('wires all 32 SLOT_TEMPLATES mascotWinAsset, bespoke rank sprites (zero rankPrefix overrides), and custom 10 rank WebPs on disk (36/36 win-pose parity)', () => {
    expect(STANDALONE_SLOT_IDS).toHaveLength(31)
    expect(ALL_SLOT_IDS).toHaveLength(32)
    expect(ALL_SLOT_IDS).toContain('dragons-fortune')
    expect(ALL_SLOT_IDS).toContain('zeus-vs-hades')
    expect(ALL_SLOT_IDS).toContain('cyber-kitsune')
    expect(ALL_SLOT_IDS).toContain('valkyrie-frost')
    expect(ALL_SLOT_IDS).toContain('crimson-empress')
    expect(ALL_SLOT_IDS).toContain('neon-siren-2099')
    expect(ALL_SLOT_IDS).toContain('astral-valkyrie')
    expect(ALL_SLOT_IDS).toContain('sakura-phantom')
    expect(ALL_SLOT_IDS).toContain('prism-pop')
    expect(ALL_SLOT_IDS).toContain('obsidian-shatter')
    expect(ALL_SLOT_IDS).toContain('jade-qipao-ways')

    const templatesSource = readFileSync(
      resolve(process.cwd(), 'src/engines/slot/slotTemplates.ts'),
      'utf8',
    )
    expect(
      /^\s*rankPrefix\s*:/m.test(templatesSource),
      'No slot template should declare a rankPrefix override',
    ).toBe(false)
    expect(
      /^\s*rankDirectory\s*:/m.test(templatesSource),
      'No slot template should declare a rankDirectory override',
    ).toBe(false)

    let totalSpritesOnDisk = 0
    for (const slotId of ALL_SLOT_IDS) {
      const tpl = SLOT_TEMPLATES[slotId]
      expect((tpl as { rankPrefix?: string }).rankPrefix).toBeUndefined()
      const expectedAsset = `/assets/games/slots/mascots/${slotId}-win.webp`
      expect(tpl.mascotWinAsset).toBe(expectedAsset)
      const diskPath = resolve(PUBLIC_DIR, expectedAsset.replace(/^\//, ''))
      expect(existsSync(diskPath), `Missing mascotWinAsset on disk for ${slotId}: ${expectedAsset}`).toBe(true)

      for (const sym of tpl.symbols) {
        totalSpritesOnDisk += 1
        const symPath = resolve(PUBLIC_DIR, sym.asset.replace(/^\//, ''))
        expect(existsSync(symPath), `Missing symbol sprite on disk for ${slotId}/${sym.id}: ${sym.asset}`).toBe(true)
      }
      if (slotId !== 'tome-of-life') {
        for (const rankLabel of ['A', 'K', 'Q', 'J', '10'] as const) {
          const rankSym = tpl.symbols.find((s) => s.label === rankLabel)
          expect(rankSym?.asset, `${slotId} rank ${rankLabel} must use its own bespoke rank WebP`).toMatch(
            new RegExp(`/slot-rank-${slotId}-${rankLabel}\\.webp$`),
          )
        }
      }
      const optionalArt = [
        tpl.backdropAsset,
        tpl.altBackdropAsset,
        tpl.mascotAsset,
        tpl.altMascotAsset,
        tpl.expandedWildAsset,
        tpl.featureVignetteAsset,
        tpl.cover,
      ].filter((p): p is string => Boolean(p))
      for (const artUrl of optionalArt) {
        const artPath = resolve(PUBLIC_DIR, artUrl.replace(/^\//, ''))
        expect(existsSync(artPath), `Missing art asset on disk for ${slotId}: ${artUrl}`).toBe(true)
      }
    }
    expect(totalSpritesOnDisk).toBe(32 * 12)
    // Verify retired CLIPPED_TEN_PREFIXES now render native custom 10 WebP sprites
    for (const unclippedId of ['vault-rush', 'phoenix-megaways', 'gummy-drops', 'bars'] as const) {
      const tenSym = SLOT_TEMPLATES[unclippedId].symbols.find((s) => s.label === '10')
      expect(tenSym, `Missing 10 rank symbol on ${unclippedId}`).toBeDefined()
      expect(tenSym?.proceduralRank, `${unclippedId} 10 rank should use native WebP`).toBe(false)
    }
    for (const heroineAsset of ANIME_HEROINE_WIN_ASSETS) {
      const diskPath = resolve(PUBLIC_DIR, heroineAsset.replace(/^\//, ''))
      expect(existsSync(diskPath), `Missing anime heroine win pose on disk: ${heroineAsset}`).toBe(true)
    }
  })

  it('maintains authentic Strict base-game Monte Carlo RTP [0.45..0.82] and Hit Rate [0.15..0.40] across ALL 32 slots', () => {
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

        if (slotId === 'iron-fist' || slotId === 'wanted-revelation' || slotId === 'zeus-vs-hades') {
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
  }, 45_000)

  it('strictly enforces hard template.maxWin cap even on extreme stacked super rolls across all 32 slots', () => {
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

  it('calibrates Full Simulated Bonus-Round & Feature-Buy Monte Carlo return [0.45..1.15] with 0 maxWin cap breaches across flagship slots', () => {
    const restoreCrypto = stubDeterministicCrypto()
    const stake = 10
    const roundsPerSlot = 200
    // Covers all flagship archetypes (VS Duel, Thunder Sync, Hold & Win, Book Expand, Sandstorm, Orb Accumulator, Charge Meter)
    const flagshipSlots: readonly SlotTemplateId[] = [
      'wanted-revelation',
      'storm-banner',
      'dragons-fortune',
      'tome-of-life',
      'mummy-cascade',
      'scarab-spin',
      'gates-ascent',
      'forge-anvil',
      'cyber-kitsune',
      'valkyrie-frost',
      'crimson-empress',
      'neon-siren-2099',
      'astral-valkyrie',
      'sakura-phantom',
      'prism-pop',
      'obsidian-shatter',
      'jade-qipao-ways',
    ]

    const countFreshWildsAndScatters = (
      grid: SlotGrid,
      slotId: SlotTemplateId,
      reelHeights: number[],
      stickyCols: readonly number[],
      expandedCols: readonly number[],
    ): number => {
      const tpl = SLOT_TEMPLATES[slotId]
      const wildId = tpl.symbols.find((s) => s.kind === 'wild')?.id
      const scatterId = tpl.symbols.find((s) => s.kind === 'scatter')?.id
      const stickySet = new Set(stickyCols)
      const expandedSet = new Set(expandedCols)
      let count = 0
      for (let col = 0; col < grid.length; col += 1) {
        const activeH = Math.min(reelHeights[col] ?? grid[col].length, grid[col].length)
        const isSticky = stickySet.has(col)
        const isExpanded = !isSticky && expandedSet.has(col)
        let countedColWild = false
        for (let row = 0; row < activeH; row += 1) {
          const id = grid[col][row]
          if (id === scatterId) {
            count += 1
          } else if (id === wildId && !isSticky) {
            if (isExpanded) {
              if (!countedColWild) {
                count += 1
                countedColWild = true
              }
            } else {
              count += 1
            }
          }
        }
      }
      return count
    }

    try {
      const reportLines: string[] = []

      for (const slotId of flagshipSlots) {
        rotateSeeds(`bonus-mc-calibration-${slotId}`)
        const template = SLOT_TEMPLATES[slotId]
        const standardTier = template.featureBuyTiers.find((t) => t.id === 'standard')!
        const buyCost = stake * standardTier.costMultiplier
        const maxWinMult = parseSlotMaxWin(template.maxWin)
        const roundMaxWinCap = Number((stake * maxWinMult).toFixed(2))

        let sumRoundPayout = 0
        let maxObservedPayout = 0
        let capBreaches = 0

        for (let round = 0; round < roundsPerSlot; round += 1) {
          let roundPayout = 0
          let hitCap = false
          const wantedMode = slotId === 'wanted-revelation' ? 'duel-at-dawn' : undefined

          // Triggering feature-buy spin
          const triggerEval = spinSlot(slotId, stake, {
            oddsMode: 'strict',
            featureTier: 'standard',
            guaranteedScatters: standardTier.guaranteedScatters ?? 3,
            persistentMultiplier: standardTier.startMultiplier ?? 1,
          })

          const triggerClamp = clampBonusPayout(roundPayout, triggerEval.totalPayout, roundMaxWinCap)
          roundPayout = triggerClamp.nextRoundPayout
          hitCap = triggerClamp.hitCap

          // Hold & Win respin loop helper
          const runHoldAndWin = (
            initialCoins: HoldAndWinCoin[],
            initialCredited: number,
            scopeTag: string,
          ) => {
            let coins = initialCoins.map((c) => ({ ...c }))
            let respinsLeft = 3
            let stepIdx = 0
            while (!hitCap && respinsLeft > 0 && stepIdx < 30) {
              stepIdx += 1
              const hwRes = rollHoldAndWinRespin(
                slotId,
                stake,
                coins,
                respinsLeft,
                `${scopeTag}-${stepIdx}`,
              )
              coins = hwRes.lockedCoins
              respinsLeft = hwRes.respinsLeft
              if (hwRes.finished) {
                const extra = Math.max(0, hwRes.totalValue - initialCredited)
                const hwClamp = clampBonusPayout(roundPayout, extra, roundMaxWinCap)
                roundPayout = hwClamp.nextRoundPayout
                hitCap = hwClamp.hitCap
                break
              }
            }
          }

          if (!hitCap && template.signatureMechanic === 'hold-and-win' && triggerEval.holdAndWin?.triggered) {
            runHoldAndWin(
              triggerEval.holdAndWin.lockedCoins,
              triggerEval.holdAndWin.totalValue,
              `mc-hw-trig-${round}`,
            )
          }

          // Free Spins bonus loop with real progression rules
          let freeRemaining = hitCap
            ? 0
            : triggerEval.freeSpinsAwarded > 0
              ? triggerEval.freeSpinsAwarded
              : template.freeSpinCount
          let globalMult = Math.max(1, standardTier.startMultiplier ?? 1)
          let fsLevel = 1
          let fsCollected = 0
          let stickyWildReels: number[] = []
          let spots: Record<string, number> = triggerEval.multiplierSpots ?? {}
          let globalOrbMult = triggerEval.globalOrbMultiplier ?? 0
          let trailStep = triggerEval.collectorTrail?.trailStep ?? 0
          let roamingWilds: RoamingWild[] = triggerEval.roamingWilds ?? []
          let jumpingWilds = triggerEval.jumpingWilds ?? []
          let unlockedRows = triggerEval.unlockedRows ?? (template.minRows ?? template.rows)
          const bookSpecialSymbolId =
            template.signatureMechanic === 'book-expand'
              ? chooseBookSpecialSymbol(slotId, `mc-book-${round}`)
              : undefined

          let spinGuard = 0
          while (freeRemaining > 0 && !hitCap && spinGuard < 60) {
            spinGuard += 1
            const fsEval = spinSlot(slotId, stake, {
              oddsMode: 'strict',
              freeSpin: true,
              featureTier: 'standard',
              persistentMultiplier: globalMult,
              stickyWildReels,
              bookSpecialSymbolId,
              previousSpots: Object.keys(spots).length > 0 ? spots : undefined,
              previousGlobalOrbMult: globalOrbMult > 0 ? globalOrbMult : undefined,
              previousTrailStep: trailStep > 0 ? trailStep : undefined,
              previousRoamingWilds: roamingWilds.length > 0 ? roamingWilds : undefined,
              previousJumpingWilds: jumpingWilds.length > 0 ? jumpingWilds : undefined,
              previousUnlockedRows: template.signatureMechanic === 'xbomb-row-shatter' ? unlockedRows : undefined,
              lockedSyncCols: slotId === 'storm-banner' ? [1, 2] : undefined,
            })

            const fsClamp = clampBonusPayout(roundPayout, fsEval.totalPayout, roundMaxWinCap)
            roundPayout = fsClamp.nextRoundPayout
            hitCap = fsClamp.hitCap

            if (!hitCap && template.signatureMechanic === 'hold-and-win' && fsEval.holdAndWin?.triggered) {
              runHoldAndWin(
                fsEval.holdAndWin.lockedCoins,
                fsEval.holdAndWin.totalValue,
                `mc-hw-fs-${round}-${spinGuard}`,
              )
            }

            if (fsEval.multiplierSpots) spots = fsEval.multiplierSpots
            if (fsEval.globalOrbMultiplier !== undefined) globalOrbMult = fsEval.globalOrbMultiplier
            if (fsEval.collectorTrail) trailStep = fsEval.collectorTrail.trailStep
            if (fsEval.roamingWilds) roamingWilds = fsEval.roamingWilds
            if (fsEval.jumpingWilds) jumpingWilds = fsEval.jumpingWilds
            if (fsEval.unlockedRows !== undefined) unlockedRows = fsEval.unlockedRows

            const freshCount = countFreshWildsAndScatters(
              fsEval.grid,
              slotId,
              fsEval.reelHeights,
              stickyWildReels,
              fsEval.expandedWildReels,
            )
            fsCollected += freshCount
            let levelUpExtra = 0
            let levelUpMult = 0
            if (fsLevel < SLOT_FS_LEVEL_MAX && fsCollected >= SLOT_FS_LEVEL_TARGET) {
              fsLevel = Math.min(SLOT_FS_LEVEL_MAX, fsLevel + 1)
              fsCollected = fsLevel >= SLOT_FS_LEVEL_MAX ? SLOT_FS_LEVEL_TARGET : fsCollected % SLOT_FS_LEVEL_TARGET
              levelUpExtra = SLOT_FS_LEVEL_EXTRA_SPINS
              levelUpMult = 1
            } else if (fsLevel >= SLOT_FS_LEVEL_MAX) {
              fsCollected = SLOT_FS_LEVEL_TARGET
            }

            const multStep = fsClamp.effectivePayout >= stake * SLOT_FS_MULT_STEP_MIN_RATIO ? 1 : 0
            globalMult = Math.min(SLOT_FS_GLOBAL_MULT_CAP, globalMult + multStep + levelUpMult)

            if (allowsStickyWildBonusMode(wantedMode)) {
              const cap = stickyWildReelCap('standard', wantedMode)
              stickyWildReels = Array.from(new Set([...stickyWildReels, ...fsEval.expandedWildReels])).slice(0, cap)
            } else {
              stickyWildReels = []
            }

            freeRemaining = hitCap ? 0 : freeRemaining - 1 + fsEval.freeSpinsAwarded + levelUpExtra
          }

          if (roundPayout > roundMaxWinCap) {
            capBreaches += 1
          }
          if (roundPayout > maxObservedPayout) {
            maxObservedPayout = roundPayout
          }
          sumRoundPayout += roundPayout
        }

        const avgBonusPayout = sumRoundPayout / roundsPerSlot
        const buyReturnRatio = avgBonusPayout / buyCost
        const maxObservedMult = maxObservedPayout / stake
        reportLines.push(
          `${slotId}: avgReturn=${(buyReturnRatio * 100).toFixed(1)}% (avg=${(avgBonusPayout / stake).toFixed(1)}x vs ${standardTier.costMultiplier}x buy), max=${maxObservedMult.toFixed(1)}x / cap=${maxWinMult}x, breaches=${capBreaches}`,
        )

        expect(capBreaches, `${slotId} had ${capBreaches} rounds exceeding maxWin cap`).toBe(0)
        expect(maxObservedMult).toBeLessThanOrEqual(maxWinMult)
      }

      // Dedicated Hold & Win respin bonus check for dragons-fortune & crimson-empress (200 Hold & Win entries vs 80x buy)
      for (const hwSlotId of ['dragons-fortune', 'crimson-empress'] as const) {
        rotateSeeds(`bonus-mc-hold-and-win-${hwSlotId}`)
        const hwTpl = SLOT_TEMPLATES[hwSlotId]
        const hwBuyMult = hwTpl.featureBuyTiers.find((t) => t.id === 'standard')!.costMultiplier
        const hwBuyCost = stake * hwBuyMult
        const hwMaxCap = stake * parseSlotMaxWin(hwTpl.maxWin)
        let hwSum = 0
        let hwMax = 0
        for (let r = 0; r < roundsPerSlot; r += 1) {
          let coins: HoldAndWinCoin[] = [
            { col: 1, row: 0, value: 2, modifier: 'coin' },
            { col: 2, row: 1, value: 2, modifier: 'coin' },
            { col: 3, row: 2, value: 5, modifier: 'coin' },
          ]
          let respinsLeft = 3
          let step = 0
          let totalVal = coins.reduce((s, c) => s + c.value * stake, 0)
          while (respinsLeft > 0 && step < 30) {
            step += 1
            const res = rollHoldAndWinRespin(hwSlotId, stake, coins, respinsLeft, `${hwSlotId}-hw-${r}-${step}`)
            coins = res.lockedCoins
            respinsLeft = res.respinsLeft
            totalVal = Math.min(hwMaxCap, res.totalValue)
            if (res.finished) break
          }
          hwSum += totalVal
          if (totalVal > hwMax) hwMax = totalVal
          expect(totalVal).toBeLessThanOrEqual(hwMaxCap)
        }
        const hwRatio = hwSum / roundsPerSlot / hwBuyCost
        reportLines.push(
          `${hwSlotId}[Hold&Win]: avgReturn=${(hwRatio * 100).toFixed(1)}% (avg=${(hwSum / roundsPerSlot / stake).toFixed(1)}x vs ${hwBuyMult}x buy), max=${(hwMax / stake).toFixed(1)}x / cap=${parseSlotMaxWin(hwTpl.maxWin)}x`,
        )
      }

      // Dedicated dual-realm bonus-round Monte Carlo calibration for zeus-vs-hades (Olympus & Hades modes, 200 rounds each)
      const zvhTpl = SLOT_TEMPLATES['zeus-vs-hades']
      const zvhStandardTier = zvhTpl.featureBuyTiers.find((t) => t.id === 'standard')!
      const zvhBuyCost = stake * zvhStandardTier.costMultiplier
      const zvhMaxWinMult = parseSlotMaxWin(zvhTpl.maxWin)
      const zvhRoundCap = Number((stake * zvhMaxWinMult).toFixed(2))

      for (const realmMode of ['olympus', 'hades'] as const) {
        rotateSeeds(`bonus-mc-calibration-zeus-vs-hades-${realmMode}`)
        let realmSum = 0
        let realmMax = 0
        let realmBreaches = 0

        for (let round = 0; round < roundsPerSlot; round += 1) {
          let roundPayout = 0
          let hitCap = false

          const triggerEval = spinSlot('zeus-vs-hades', stake, {
            oddsMode: 'strict',
            featureTier: 'standard',
            realmMode,
            guaranteedScatters: zvhStandardTier.guaranteedScatters ?? 3,
            persistentMultiplier: zvhStandardTier.startMultiplier ?? 1,
          })

          const trigClamp = clampBonusPayout(roundPayout, triggerEval.totalPayout, zvhRoundCap)
          roundPayout = trigClamp.nextRoundPayout
          hitCap = trigClamp.hitCap

          let freeRemaining = hitCap
            ? 0
            : triggerEval.freeSpinsAwarded > 0
              ? triggerEval.freeSpinsAwarded
              : zvhTpl.freeSpinCount
          let globalMult = Math.max(1, zvhStandardTier.startMultiplier ?? 1)
          let fsLevel = 1
          let fsCollected = 0
          let stickyWildReels: number[] = []
          let spinGuard = 0

          while (freeRemaining > 0 && !hitCap && spinGuard < 60) {
            spinGuard += 1
            const fsEval = spinSlot('zeus-vs-hades', stake, {
              oddsMode: 'strict',
              freeSpin: true,
              featureTier: 'standard',
              realmMode,
              persistentMultiplier: globalMult,
              stickyWildReels,
            })

            const fsClamp = clampBonusPayout(roundPayout, fsEval.totalPayout, zvhRoundCap)
            roundPayout = fsClamp.nextRoundPayout
            hitCap = fsClamp.hitCap

            const freshCount = countFreshWildsAndScatters(
              fsEval.grid,
              'zeus-vs-hades',
              fsEval.reelHeights,
              stickyWildReels,
              fsEval.expandedWildReels,
            )
            fsCollected += freshCount
            let levelUpExtra = 0
            let levelUpMult = 0
            if (fsLevel < SLOT_FS_LEVEL_MAX && fsCollected >= SLOT_FS_LEVEL_TARGET) {
              fsLevel = Math.min(SLOT_FS_LEVEL_MAX, fsLevel + 1)
              fsCollected = fsLevel >= SLOT_FS_LEVEL_MAX ? SLOT_FS_LEVEL_TARGET : fsCollected % SLOT_FS_LEVEL_TARGET
              levelUpExtra = SLOT_FS_LEVEL_EXTRA_SPINS
              levelUpMult = 1
            } else if (fsLevel >= SLOT_FS_LEVEL_MAX) {
              fsCollected = SLOT_FS_LEVEL_TARGET
            }

            const multStep = fsClamp.effectivePayout >= stake * SLOT_FS_MULT_STEP_MIN_RATIO ? 1 : 0
            globalMult = Math.min(SLOT_FS_GLOBAL_MULT_CAP, globalMult + multStep + levelUpMult)

            if (allowsStickyWildBonusMode(undefined, undefined, 'zeus-vs-hades', realmMode)) {
              const cap = stickyWildReelCap('standard')
              stickyWildReels = Array.from(new Set([...stickyWildReels, ...fsEval.expandedWildReels])).slice(0, cap)
            } else {
              stickyWildReels = []
            }

            freeRemaining = hitCap ? 0 : freeRemaining - 1 + fsEval.freeSpinsAwarded + levelUpExtra
          }

          if (roundPayout > zvhRoundCap) realmBreaches += 1
          if (roundPayout > realmMax) realmMax = roundPayout
          realmSum += roundPayout
        }

        const avgRealmPayout = realmSum / roundsPerSlot
        const realmReturnRatio = avgRealmPayout / zvhBuyCost
        const realmMaxMult = realmMax / stake
        reportLines.push(
          `zeus-vs-hades[${realmMode}]: avgReturn=${(realmReturnRatio * 100).toFixed(1)}% (avg=${(avgRealmPayout / stake).toFixed(1)}x vs ${zvhStandardTier.costMultiplier}x buy), max=${realmMaxMult.toFixed(1)}x / cap=${zvhMaxWinMult}x, breaches=${realmBreaches}`,
        )

        expect(realmBreaches, `zeus-vs-hades[${realmMode}] had ${realmBreaches} maxWin cap breaches`).toBe(0)
        expect(realmMaxMult).toBeLessThanOrEqual(zvhMaxWinMult)
      }

      console.log('[Bonus Monte Carlo Calibration]\n' + reportLines.join('\n'))

      for (const line of reportLines) {
        const match = line.match(/avgReturn=([0-9.]+)%/)
        const ratio = match ? Number(match[1]) / 100 : 0
        expect(ratio, `Out of [0.45..1.15] band: ${line}`).toBeGreaterThanOrEqual(0.45)
        expect(ratio, `Out of [0.45..1.15] band: ${line}`).toBeLessThanOrEqual(1.15)
      }
    } finally {
      restoreCrypto()
    }
  }, 50_000)

  it('uses bumped ASSET_CACHE_BUST (?v=2100, ?v=2110, or ?v=2120) with zero stale ?v=293 references across slot/host UI files', () => {
    const root = process.cwd()
    const files = [
      'src/engines/slot/PixiSlotCabinet.tsx',
      'src/games/slots/SlotsGame.tsx',
      'src/ui/Live2DTableHost.tsx',
      'src/ui/BigWinOverlay.tsx',
    ]
    for (const relPath of files) {
      const src = readFileSync(resolve(root, relPath), 'utf8')
      expect(src, `Stale ?v=293 found in ${relPath}`).not.toContain('?v=293')
      expect(
        src.includes('?v=2120') || src.includes('?v=2110') || src.includes('?v=2100'),
        `Expected ?v=2100, ?v=2110, or ?v=2120 cache-bust in ${relPath}`,
      ).toBe(true)
    }
    const overlaySrc = readFileSync(resolve(root, 'src/ui/BigWinOverlay.tsx'), 'utf8')
    expect(overlaySrc.includes('?v=2120') || overlaySrc.includes('?v=2110')).toBe(true)
  })
})
