import { beforeEach, describe, expect, it } from 'vitest'
import { STARTING_BALANCE, walletStore } from '../walletStore'
import {
  DAILY_RELOAD_COOLDOWN_MS,
  DAILY_RELOAD_GC,
  MAX_RAKEBACK_CLAIM_GC,
  PRACTICE_RAIN_COOLDOWN_MS,
  PRACTICE_RAIN_GC,
  VIP_TIERS,
  computePendingRakeback,
  getVipProgress,
  getVipTierForWagered,
  progressionStore,
} from '../progressionStore'

describe('core/progressionStore', () => {
  beforeEach(() => {
    walletStore.getState().resetBalance()
    progressionStore.getState().resetProgression()
  })

  it('resolves exact VIP tiers across Bronze → Diamond wager thresholds', () => {
    expect(VIP_TIERS.map((t) => t.id)).toEqual([
      'bronze',
      'silver',
      'gold',
      'platinum',
      'diamond',
    ])
    expect(getVipTierForWagered(0).id).toBe('bronze')
    expect(getVipTierForWagered(2_499.99).id).toBe('bronze')
    expect(getVipTierForWagered(2_500).id).toBe('silver')
    expect(getVipTierForWagered(15_000).id).toBe('gold')
    expect(getVipTierForWagered(75_000).id).toBe('platinum')
    expect(getVipTierForWagered(250_000).id).toBe('diamond')
  })

  it('computes VIP progress percentage and remaining GC accurately', () => {
    const midBronze = getVipProgress(1_250)
    expect(midBronze.current.id).toBe('bronze')
    expect(midBronze.next?.id).toBe('silver')
    expect(midBronze.progressPct).toBe(50)
    expect(midBronze.remainingGc).toBe(1_250)

    const apex = getVipProgress(300_000)
    expect(apex.current.id).toBe('diamond')
    expect(apex.next).toBeNull()
    expect(apex.progressPct).toBe(100)
    expect(apex.remainingGc).toBe(0)
  })

  it('calculates virtual practice rakeback (5%–15%) with cap and resets unclaimed volume on claim', () => {
    walletStore.setState({ totalWagered: 500 })
    const pendingBronze = computePendingRakeback(500, 0)
    expect(pendingBronze.rate).toBe(0.05)
    expect(pendingBronze.rakebackGc).toBe(25)

    const claim = progressionStore.getState().claimRakeback(1_700_000_000_000)
    expect(claim.ok).toBe(true)
    expect(claim.amountGc).toBe(25)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 25)
    expect(progressionStore.getState().claimedRakebackWagered).toBe(500)

    // Second immediate claim without new wager volume must fail cleanly
    const second = progressionStore.getState().claimRakeback(1_700_000_001_000)
    expect(second.ok).toBe(false)
    expect(second.amountGc).toBe(0)

    // Huge diamond volume respects MAX_RAKEBACK_CLAIM_GC cap
    const capped = computePendingRakeback(500_000, 0)
    expect(capped.rate).toBe(0.15)
    expect(capped.rakebackGc).toBe(MAX_RAKEBACK_CLAIM_GC)
  })

  it('handles rakeback gracefully after a wallet balance reset reduces totalWagered', () => {
    walletStore.setState({ totalWagered: 1_000 })
    expect(progressionStore.getState().claimRakeback(1_700_000_000_000).ok).toBe(true)

    walletStore.getState().resetBalance()
    walletStore.setState({ totalWagered: 200 })
    const pending = computePendingRakeback(200, progressionStore.getState().claimedRakebackWagered)
    expect(pending.unclaimedVolumeGc).toBe(0)
  })

  it('gates Daily Practice Reload (+500 GC) with a strict 24-hour cooldown', () => {
    const t0 = 1_700_000_000_000
    const first = progressionStore.getState().claimDailyReload(t0)
    expect(first.ok).toBe(true)
    expect(first.amountGc).toBe(DAILY_RELOAD_GC)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + DAILY_RELOAD_GC)

    // Blocked inside cooldown window
    const blocked = progressionStore.getState().claimDailyReload(t0 + DAILY_RELOAD_COOLDOWN_MS - 1_000)
    expect(blocked.ok).toBe(false)
    expect(blocked.amountGc).toBe(0)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + DAILY_RELOAD_GC)

    // Allowed once cooldown elapses
    const nextDay = progressionStore.getState().claimDailyReload(t0 + DAILY_RELOAD_COOLDOWN_MS + 1)
    expect(nextDay.ok).toBe(true)
    expect(nextDay.amountGc).toBe(DAILY_RELOAD_GC)
    expect(progressionStore.getState().dailyReloadCount).toBe(2)
  })

  it('enforces tier unlock requirements and one-time idempotency on Level-Up Chests', () => {
    // Bronze is unlocked at 0 GC
    const bronzeClaim = progressionStore.getState().claimTierBonus('bronze', 1_700_000_000_000)
    expect(bronzeClaim.ok).toBe(true)
    expect(bronzeClaim.amountGc).toBe(250)

    // Duplicate Bronze claim is rejected
    expect(progressionStore.getState().claimTierBonus('bronze', 1_700_000_001_000).ok).toBe(false)

    // Silver is locked below 2,500 GC wagered
    expect(progressionStore.getState().claimTierBonus('silver', 1_700_000_002_000).ok).toBe(false)

    // Unlock Silver at 2,500 GC and claim 1,000 GC chest
    walletStore.setState({ totalWagered: 2_500 })
    const silverClaim = progressionStore.getState().claimTierBonus('silver', 1_700_000_003_000)
    expect(silverClaim.ok).toBe(true)
    expect(silverClaim.amountGc).toBe(1_000)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 1_250)
  })

  it('enforces daily idempotency on mission claims and resets on the next UTC day', () => {
    const day1 = Date.UTC(2027, 0, 1, 12, 0, 0)
    const day2 = Date.UTC(2027, 0, 2, 0, 5, 0)

    const first = progressionStore.getState().claimMission('slot-spins-10', 300, day1)
    expect(first.ok).toBe(true)
    expect(first.amountGc).toBe(300)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 300)

    // Same mission on same UTC day must be idempotent (rejected)
    const dup = progressionStore.getState().claimMission('slot-spins-10', 300, day1 + 60_000)
    expect(dup.ok).toBe(false)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 300)

    // Next UTC day allows claiming again
    const nextDay = progressionStore.getState().claimMission('slot-spins-10', 300, day2)
    expect(nextDay.ok).toBe(true)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 600)
  })

  it('gates Practice GC Rain (+250 GC) with a strict 5-minute cooldown', () => {
    const t0 = 1_700_000_000_000
    const first = progressionStore.getState().claimPracticeRain(t0)
    expect(first.ok).toBe(true)
    expect(first.amountGc).toBe(PRACTICE_RAIN_GC)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + PRACTICE_RAIN_GC)

    // Blocked at 4 minutes 59 seconds
    const blocked = progressionStore.getState().claimPracticeRain(t0 + PRACTICE_RAIN_COOLDOWN_MS - 1_000)
    expect(blocked.ok).toBe(false)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + PRACTICE_RAIN_GC)

    // Allowed at 5 minutes + 1ms
    const second = progressionStore.getState().claimPracticeRain(t0 + PRACTICE_RAIN_COOLDOWN_MS + 1)
    expect(second.ok).toBe(true)
    expect(second.amountGc).toBe(PRACTICE_RAIN_GC)
    expect(progressionStore.getState().practiceRainCount).toBe(2)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + PRACTICE_RAIN_GC * 2)
  })
})
