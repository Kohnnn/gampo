import { beforeEach, describe, expect, it } from 'vitest'
import { AUDIO_MANIFEST } from '../audio'
import { bonusHuntStore, computeHuntTelemetry } from '../bonusHuntStore'
import { rotateSeeds } from '../rng'
import {
  buildDeterministicReplayEvaluation,
  SPIN_REPLAY_MIN_MULT,
  spinReplayStore,
} from '../spinReplayStore'
import { walletStore } from '../walletStore'
import {
  BONUS_VOLATILITY_PICKS,
  rollBonusGambleWheel,
} from '../../engines/slot/PixiSlotCabinet'
import {
  evaluateSlot,
  parseSlotMaxWin,
  spinSlot,
  type SlotGrid,
} from '../../engines/slot/slotMath'
import { SLOT_TEMPLATES } from '../../engines/slot/slotTemplates'

describe('Wave 2: Seed-Deterministic Spin Replay, Bonus Hunt Opening Theater & New Mechanics', () => {
  beforeEach(() => {
    spinReplayStore.getState().clearReplays()
    bonusHuntStore.getState().clearHunt()
  })

  it('persists only notable hits (>= 10x) in spinReplayStore and reconstructs bit-identical deterministic replays with zero balance mutation', () => {
    const balanceBefore = walletStore.getState().balance

    // Below threshold (< 10x) must be ignored
    const ignored = spinReplayStore.getState().recordNotableSpin({
      slotId: 'prism-pop',
      clientSeed: 'replay-client-seed-01',
      serverSeedHash: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      nonce: 7,
      stake: 10,
      betMode: 'base',
      oddsMode: 'strict',
      winMultiplier: SPIN_REPLAY_MIN_MULT - 0.5,
      totalPayout: 95,
    })
    expect(ignored).toBeNull()
    expect(spinReplayStore.getState().replays).toHaveLength(0)

    // Notable hit (>= 10x) is persisted
    const saved = spinReplayStore.getState().recordNotableSpin({
      slotId: 'obsidian-shatter',
      clientSeed: 'replay-client-seed-01',
      serverSeedHash: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      nonce: 42,
      stake: 10,
      betMode: 'super',
      oddsMode: 'strict',
      winMultiplier: 125.5,
      totalPayout: 1255,
      timestamp: 1700000000000,
    })
    expect(saved).not.toBeNull()
    expect(saved!.id).toMatch(/^rep-obsidian-shatter-42-/)
    expect(spinReplayStore.getState().getReplayById(saved!.id)).toEqual(saved)

    // Reconstruct twice — MUST be 100% identical and NEVER mutate wallet balance
    const evalA = buildDeterministicReplayEvaluation(saved!)
    const evalB = buildDeterministicReplayEvaluation(saved!)
    expect(evalA.grid).toEqual(evalB.grid)
    expect(evalA.reelHeights).toEqual(evalB.reelHeights)
    expect(evalA.totalPayout).toBe(1255)
    expect(evalB.totalPayout).toBe(1255)
    expect(evalA.effectiveMultiplier).toBe(evalB.effectiveMultiplier)
    expect(walletStore.getState().balance).toBe(balanceBefore)
  })

  it('tracks Bonus Hunt Opening Theater telemetry: Start Cost, Remaining, Running Total, Break-Even Avg x, Current ROI %, and Best/Worst Hit', () => {
    const b1 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'prism-pop',
      slotTitle: 'Prism Pop',
      stakeGc: 10,
      freeSpins: 8,
      triggerCostGc: 800,
    })!
    const b2 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'obsidian-shatter',
      slotTitle: 'Obsidian Shatter',
      stakeGc: 10,
      freeSpins: 8,
      triggerCostGc: 850,
    })!
    const b3 = bonusHuntStore.getState().addQueuedBonus({
      slotId: 'vault-rush',
      slotTitle: 'Vault Rush',
      stakeGc: 20,
      freeSpins: 8,
      triggerCostGc: 1500,
    })!

    const initialTel = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
    expect(initialTel.totalCount).toBe(3)
    expect(initialTel.remainingCount).toBe(3)
    expect(initialTel.totalCostGc).toBe(3150)
    expect(initialTel.breakEvenAvgMult).toBeCloseTo(3150 / 40, 2)

    // Open bonus 1 (cold hit: 25x = 250 GC) and bonus 2 (big hit: 140x = 1400 GC)
    bonusHuntStore.getState().recordOpenedBonus(b1.id, 250)
    bonusHuntStore.getState().recordOpenedBonus(b2.id, 1400)

    const midTel = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
    expect(midTel.openedCount).toBe(2)
    expect(midTel.remainingCount).toBe(1)
    expect(midTel.totalWonGc).toBe(1650)
    expect(midTel.bestBonus?.id).toBe(b2.id)
    expect(midTel.bestBonus?.multiplier).toBe(140)
    // Remaining cost = 3150 - 1650 = 1500 across b3 stake 20 -> break-even avg x = 75.00x
    expect(midTel.breakEvenAvgMult).toBe(75)
    expect(midTel.roiPct).toBeCloseTo(((1650 - 3150) / 3150) * 100, 1)

    // Open bonus 3 (massive hit: 120x = 2400 GC -> puts hunt IN PROFIT!)
    bonusHuntStore.getState().recordOpenedBonus(b3.id, 2400)
    const finalTel = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
    expect(finalTel.remainingCount).toBe(0)
    expect(finalTel.totalWonGc).toBe(4050)
    expect(finalTel.netProfitGc).toBe(900)
    expect(finalTel.roiPct).toBeGreaterThan(28)
    expect(finalTel.bestBonus?.id).toBe(b2.id)
  })

  it('evaluates Prism Pop 7x7 orthogonal clusters + Jumping Wild hops & adjacent 2x synergy capped at 15,000x', () => {
    rotateSeeds('prism-pop-unit-verify')
    const tpl = SLOT_TEMPLATES['prism-pop']
    const hero = tpl.symbols.find((s) => s.id.endsWith('-hero'))!
    const wild = tpl.symbols.find((s) => s.kind === 'wild')!
    const ten = tpl.symbols.find((s) => s.label === '10')!

    // Build a 7x7 grid with 2 orthogonally adjacent Jumping Wilds bridging a 6-cell Hero cluster
    const grid: SlotGrid = Array.from({ length: 7 }, () => Array.from({ length: 7 }, () => ten.id))
    grid[1][1] = hero.id
    grid[1][2] = hero.id
    grid[2][1] = wild.id
    grid[2][2] = wild.id
    grid[3][1] = hero.id
    grid[3][2] = hero.id

    const evalRes = evaluateSlot('prism-pop', grid, 10, undefined, {
      freeSpin: true,
      oddsMode: 'strict',
    })

    expect(evalRes.wins.length).toBeGreaterThanOrEqual(1)
    expect(evalRes.totalPayout).toBeGreaterThan(0)
    expect(evalRes.totalPayout).toBeLessThanOrEqual(10 * parseSlotMaxWin(tpl.maxWin))
    expect(evalRes.jumpingWilds?.length).toBeGreaterThanOrEqual(2)
    // Both adjacent wilds participated and achieved 2x synergy!
    const peakWild = Math.max(...(evalRes.jumpingWilds ?? []).map((w) => w.multiplier))
    expect(peakWild).toBeGreaterThanOrEqual(2)
    expect(peakWild).toBeLessThanOrEqual(256)
  })

  it('evaluates Obsidian Shatter 6x3 -> 6x6 xBomb Row-Shatter unlock + Nudging Mystery Stacks capped at 20,000x', () => {
    rotateSeeds('obsidian-shatter-unit-verify')
    const tpl = SLOT_TEMPLATES['obsidian-shatter']
    const hero = tpl.symbols.find((s) => s.id.endsWith('-hero'))!
    const wild = tpl.symbols.find((s) => s.kind === 'wild')!
    const bonus = tpl.symbols.find((s) => s.kind === 'bonus')!
    const ten = tpl.symbols.find((s) => s.label === '10')!

    // 6x6 underlying grid starting with 3 active rows (729 ways) + 1 xBomb Wild + 1 Mystery Stack + 3-reel Hero win
    const grid: SlotGrid = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => ten.id))
    grid[0][0] = hero.id
    grid[1][0] = hero.id
    grid[2][0] = hero.id
    grid[3][1] = wild.id
    grid[4][1] = bonus.id

    const evalRes = evaluateSlot('obsidian-shatter', grid, 10, undefined, {
      oddsMode: 'strict',
      previousUnlockedRows: 3,
    })

    expect(evalRes.unlockedRows).toBeGreaterThan(3)
    expect(evalRes.unlockedRows).toBeLessThanOrEqual(6)
    expect(evalRes.waysToWin).toBe(Math.pow(evalRes.unlockedRows!, 6))
    expect((evalRes.xbombDetonations?.length ?? 0)).toBeGreaterThanOrEqual(1)
    expect((evalRes.obsidianMysteryReveals?.length ?? 0)).toBeGreaterThanOrEqual(1)
    expect(evalRes.totalPayout).toBeLessThanOrEqual(10 * parseSlotMaxWin(tpl.maxWin))

    // Super Bonus starts directly at 6x6 (46,656 ways)
    const superSpin = spinSlot('obsidian-shatter', 10, {
      oddsMode: 'strict',
      featureTier: 'super',
      freeSpin: true,
      persistentMultiplier: 2,
    })
    expect(superSpin.unlockedRows).toBe(6)
    expect(superSpin.waysToWin).toBe(46_656)
    expect(superSpin.totalPayout).toBeLessThanOrEqual(10 * 20_000)
  })

  it('runs provably-fair Bonus Entry Gamble Wheel (~55% win rate, 3x consolation on miss) and registers Wave 2 audio cues', () => {
    rotateSeeds('gamble-wheel-fairness-check')
    let wins = 0
    const trials = 1000
    for (let i = 0; i < trials; i += 1) {
      const outcome = rollBonusGambleWheel('prism-pop', `trial-${i}`)
      expect(outcome.winThreshold).toBe(0.55)
      if (outcome.won) {
        wins += 1
        expect(outcome.upgradedSpinsDelta).toBe(4)
        expect(outcome.upgradedStartMult).toBe(2)
        expect(outcome.consolationStakeMult).toBe(0)
      } else {
        expect(outcome.upgradedSpinsDelta).toBe(0)
        expect(outcome.consolationStakeMult).toBe(3)
      }
    }
    const rate = wins / trials
    expect(rate).toBeGreaterThan(0.49)
    expect(rate).toBeLessThan(0.61)

    expect(BONUS_VOLATILITY_PICKS.map((p) => p.id)).toEqual(['safe', 'balanced', 'degen'])
    expect(AUDIO_MANIFEST.slotAnticipation).toBeTruthy()
    expect(AUDIO_MANIFEST.slotSlamStop).toBeTruthy()
    expect(AUDIO_MANIFEST.bonusTransform).toBeTruthy()
  })
})
