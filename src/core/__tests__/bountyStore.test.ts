import { beforeEach, describe, expect, it } from 'vitest'
import {
  bountyStore,
  useBountyStore,
  type BountyId,
} from '../bountyStore'
import { progressionStore } from '../progressionStore'
import { walletStore } from '../walletStore'

describe('core/bountyStore', () => {
  beforeEach(() => {
    walletStore.getState().resetBalance()
    progressionStore.setState({ bonusVipXp: 0 })
    bountyStore.getState().resetBounties()
  })

  it('seeds all 8 cross-game bounties with expected targets and GC/XP rewards', () => {
    expect(useBountyStore).toBe(bountyStore)
    const bounties = bountyStore.getState().bounties
    expect(bounties).toHaveLength(8)
    expect(bountyStore.getState().getClaimableCount()).toBe(0)

    const expected: Record<
      BountyId,
      { gameSlug: string; target: number; rewardGc: number; rewardXp: number }
    > = {
      'dragons-fortune-30x': { gameSlug: 'dragons-fortune', target: 30, rewardGc: 2500, rewardXp: 400 },
      'zeus-vs-hades-40x': { gameSlug: 'zeus-vs-hades', target: 40, rewardGc: 3000, rewardXp: 500 },
      'sky-blimp-8-rungs': { gameSlug: 'sky-blimp', target: 8, rewardGc: 2000, rewardXp: 350 },
      'bac-bo-3-streak': { gameSlug: 'bac-bo', target: 3, rewardGc: 1500, rewardXp: 250 },
      'cs2-classified-pull': { gameSlug: 'cases', target: 1, rewardGc: 3500, rewardXp: 500 },
      'crash-5x-cashout': { gameSlug: 'crash', target: 5, rewardGc: 1500, rewardXp: 250 },
      'blackjack-natural-21': { gameSlug: 'blackjack', target: 1, rewardGc: 1200, rewardXp: 200 },
      'sportsbook-3-leg-parlay': { gameSlug: 'sportsbook', target: 3, rewardGc: 2500, rewardXp: 400 },
    }

    for (const bounty of bounties) {
      const exp = expected[bounty.id]
      expect(exp).toBeDefined()
      expect(bounty.gameSlug).toBe(exp.gameSlug)
      expect(bounty.target).toBe(exp.target)
      expect(bounty.rewardGc).toBe(exp.rewardGc)
      expect(bounty.rewardXp).toBe(exp.rewardXp)
      expect(bounty.progress).toBe(0)
      expect(bounty.completed).toBe(false)
      expect(bounty.claimed).toBe(false)
    }
  })

  it('tracks partial progress without regressing and completes every bounty cleanly', () => {
    // Partial progress on Dragon's Fortune
    expect(bountyStore.getState().recordBountyProgress('dragons-fortune', { multiplier: 12.5 })).toEqual([])
    let dragon = bountyStore.getState().bounties.find((b) => b.id === 'dragons-fortune-30x')!
    expect(dragon.progress).toBe(12.5)
    expect(dragon.completed).toBe(false)

    // Lower multiplier should not decrease recorded peak progress
    expect(bountyStore.getState().recordBountyProgress('dragons-fortune', { multiplier: 6 })).toEqual([])
    dragon = bountyStore.getState().bounties.find((b) => b.id === 'dragons-fortune-30x')!
    expect(dragon.progress).toBe(12.5)

    // Crossing target completes and returns newly completed ID once
    expect(bountyStore.getState().recordBountyProgress('dragons-fortune', { multiplier: 45 })).toEqual([
      'dragons-fortune-30x',
    ])
    dragon = bountyStore.getState().bounties.find((b) => b.id === 'dragons-fortune-30x')!
    expect(dragon.progress).toBe(30)
    expect(dragon.completed).toBe(true)

    // Re-recording on already completed bounty returns []
    expect(bountyStore.getState().recordBountyProgress('dragons-fortune', { multiplier: 100 })).toEqual([])

    // Complete the remaining 7 bounties
    expect(bountyStore.getState().recordBountyProgress('zeus-vs-hades', { multiplier: 40 })).toEqual([
      'zeus-vs-hades-40x',
    ])
    expect(bountyStore.getState().recordBountyProgress('sky-blimp', { rungs: 5 })).toEqual([])
    expect(bountyStore.getState().recordBountyProgress('sky-blimp', { rungs: 8 })).toEqual([
      'sky-blimp-8-rungs',
    ])
    expect(bountyStore.getState().recordBountyProgress('bac-bo', { winStreak: 3 })).toEqual([
      'bac-bo-3-streak',
    ])
    expect(bountyStore.getState().recordBountyProgress('cases', { rarityTier: 'covert' })).toEqual([
      'cs2-classified-pull',
    ])
    expect(bountyStore.getState().recordBountyProgress('crash', { multiplier: 5.25 })).toEqual([
      'crash-5x-cashout',
    ])
    expect(bountyStore.getState().recordBountyProgress('blackjack', { natural21: false })).toEqual([])
    expect(bountyStore.getState().recordBountyProgress('blackjack', { natural21: true })).toEqual([
      'blackjack-natural-21',
    ])
    expect(bountyStore.getState().recordBountyProgress('sportsbook', { parlayLegsWon: 2 })).toEqual([])
    expect(bountyStore.getState().recordBountyProgress('sportsbook', { parlayLegsWon: 3 })).toEqual([
      'sportsbook-3-leg-parlay',
    ])

    expect(bountyStore.getState().getClaimableCount()).toBe(8)
  })

  it('claims completed bounties idempotently, crediting Virtual GC wallet and VIP XP once', () => {
    // Uncompleted claim must fail cleanly
    const early = bountyStore.getState().claimBounty('zeus-vs-hades-40x')
    expect(early).toEqual({ ok: false, rewardGc: 0, rewardXp: 0 })

    // Complete zeus-vs-hades-40x
    bountyStore.getState().recordBountyProgress('zeus-vs-hades', { multiplier: 60 })
    expect(bountyStore.getState().getClaimableCount()).toBe(1)

    const balanceBefore = walletStore.getState().balance
    const walletXpBefore = walletStore.getState().xp
    const bonusVipXpBefore = progressionStore.getState().bonusVipXp

    const firstClaim = bountyStore.getState().claimBounty('zeus-vs-hades-40x')
    expect(firstClaim).toEqual({ ok: true, rewardGc: 3000, rewardXp: 500 })
    expect(walletStore.getState().balance).toBe(balanceBefore + 3000)
    expect(walletStore.getState().xp).toBe(walletXpBefore + 500)
    expect(progressionStore.getState().bonusVipXp).toBe(bonusVipXpBefore + 500)
    expect(bountyStore.getState().getClaimableCount()).toBe(0)

    const bounty = bountyStore.getState().bounties.find((b) => b.id === 'zeus-vs-hades-40x')!
    expect(bounty.claimed).toBe(true)

    // Second claim must be a no-op
    const secondClaim = bountyStore.getState().claimBounty('zeus-vs-hades-40x')
    expect(secondClaim).toEqual({ ok: false, rewardGc: 0, rewardXp: 0 })
    expect(walletStore.getState().balance).toBe(balanceBefore + 3000)
    expect(walletStore.getState().xp).toBe(walletXpBefore + 500)
    expect(progressionStore.getState().bonusVipXp).toBe(bonusVipXpBefore + 500)
  })

  it('supports knife/classified CS2 rarity triggers and resets all bounties cleanly', () => {
    expect(bountyStore.getState().recordBountyProgress('cases', { rarityTier: 'classified' })).toEqual([
      'cs2-classified-pull',
    ])
    bountyStore.getState().claimBounty('cs2-classified-pull')
    bountyStore.getState().recordBountyProgress('sky-blimp', { rungs: 9 })
    expect(bountyStore.getState().getClaimableCount()).toBe(1)

    bountyStore.getState().resetBounties()
    expect(bountyStore.getState().getClaimableCount()).toBe(0)
    for (const b of bountyStore.getState().bounties) {
      expect(b.progress).toBe(0)
      expect(b.completed).toBe(false)
      expect(b.claimed).toBe(false)
    }

    expect(bountyStore.getState().recordBountyProgress('cases', { rarityTier: 'knife' })).toEqual([
      'cs2-classified-pull',
    ])
  })
})
