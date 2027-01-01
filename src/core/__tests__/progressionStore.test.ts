import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readStorage } from '../../utils/storage.js'
import { STARTING_BALANCE, walletStore } from '../walletStore'
import type { LedgerEntry } from '../types'
import {
  DAILY_MISSIONS,
  DAILY_RELOAD_COOLDOWN_MS,
  DAILY_RELOAD_GC,
  DAILY_STREAK_REWARDS,
  LIFETIME_MISSIONS,
  MAX_RAKEBACK_CLAIM_GC,
  PRACTICE_RAIN_COOLDOWN_MS,
  PRACTICE_RAIN_GC,
  PROGRESSION_STORAGE_KEY,
  VIP_TIERS,
  WEEKLY_MISSIONS,
  canClaimDailyStreak,
  computePendingRakeback,
  evaluateMissionProgress,
  getIsoWeekKey,
  getVipProgress,
  getVipTierForWagered,
  progressionStore,
} from '../progressionStore'

describe('core/progressionStore', () => {
  beforeEach(() => {
    const backing = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      get length() {
        return backing.size
      },
      key: (idx: number) => Array.from(backing.keys())[idx] ?? null,
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, String(v))
      },
      removeItem: (k: string) => {
        backing.delete(k)
      },
      clear: () => {
        backing.clear()
      },
    })
    walletStore.getState().resetBalance()
    progressionStore.getState().resetProgression()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('resolves exact VIP tiers across Bronze → Diamond wager thresholds (including bonusVipXp)', () => {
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
    expect(getVipTierForWagered(2_000, 500).id).toBe('silver')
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

    const withBonusXp = getVipProgress(1_000, 250)
    expect(withBonusXp.progressPct).toBe(50)
    expect(withBonusXp.remainingGc).toBe(1_250)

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

    const blocked = progressionStore.getState().claimDailyReload(t0 + DAILY_RELOAD_COOLDOWN_MS - 1_000)
    expect(blocked.ok).toBe(false)
    expect(blocked.amountGc).toBe(0)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + DAILY_RELOAD_GC)

    const nextDay = progressionStore.getState().claimDailyReload(t0 + DAILY_RELOAD_COOLDOWN_MS + 1)
    expect(nextDay.ok).toBe(true)
    expect(nextDay.amountGc).toBe(DAILY_RELOAD_GC)
    expect(progressionStore.getState().dailyReloadCount).toBe(2)
  })

  it('enforces tier unlock requirements and one-time idempotency on Level-Up Chests', () => {
    const bronzeClaim = progressionStore.getState().claimTierBonus('bronze', 1_700_000_000_000)
    expect(bronzeClaim.ok).toBe(true)
    expect(bronzeClaim.amountGc).toBe(250)

    expect(progressionStore.getState().claimTierBonus('bronze', 1_700_000_001_000).ok).toBe(false)
    expect(progressionStore.getState().claimTierBonus('silver', 1_700_000_002_000).ok).toBe(false)

    walletStore.setState({ totalWagered: 2_500 })
    const silverClaim = progressionStore.getState().claimTierBonus('silver', 1_700_000_003_000)
    expect(silverClaim.ok).toBe(true)
    expect(silverClaim.amountGc).toBe(1_000)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 1_250)
  })

  it('enforces daily idempotency on mission claims and resets on the next UTC day', () => {
    const day1 = Date.UTC(2027, 0, 1, 12, 0, 0)
    const day2 = Date.UTC(2027, 0, 2, 0, 5, 0)

    const first = progressionStore.getState().claimMission('spin-10-slots', 300, day1)
    expect(first.ok).toBe(true)
    expect(first.amountGc).toBe(300)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 300)

    const dup = progressionStore.getState().claimMission('spin-10-slots', 300, day1 + 60_000)
    expect(dup.ok).toBe(false)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 300)

    const nextDay = progressionStore.getState().claimMission('spin-10-slots', 300, day2)
    expect(nextDay.ok).toBe(true)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 600)
  })

  it('gates Practice GC Rain (+250 GC) with a strict 5-minute cooldown', () => {
    const t0 = 1_700_000_000_000
    const first = progressionStore.getState().claimPracticeRain(t0)
    expect(first.ok).toBe(true)
    expect(first.amountGc).toBe(PRACTICE_RAIN_GC)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + PRACTICE_RAIN_GC)

    const blocked = progressionStore.getState().claimPracticeRain(t0 + PRACTICE_RAIN_COOLDOWN_MS - 1_000)
    expect(blocked.ok).toBe(false)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + PRACTICE_RAIN_GC)

    const second = progressionStore.getState().claimPracticeRain(t0 + PRACTICE_RAIN_COOLDOWN_MS + 1)
    expect(second.ok).toBe(true)
    expect(second.amountGc).toBe(PRACTICE_RAIN_GC)
    expect(progressionStore.getState().practiceRainCount).toBe(2)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + PRACTICE_RAIN_GC * 2)
  })

  it('exposes complete Daily (6), Weekly (5), and Lifetime (6) mission catalogs and evaluates progress', () => {
    expect(DAILY_MISSIONS).toHaveLength(6)
    expect(WEEKLY_MISSIONS).toHaveLength(5)
    expect(LIFETIME_MISSIONS).toHaveLength(6)

    const now = Date.UTC(2027, 0, 6, 15, 0, 0)
    const rounds: LedgerEntry[] = [
      { id: 's1', kind: 'stake', amount: -50, balanceAfter: 950, game: 'slots', createdAt: now },
      { id: 'r1', kind: 'return', amount: 2_000, balanceAfter: 2950, game: 'slots', createdAt: now + 1000, meta: { multiplier: 40 } },
      { id: 's2', kind: 'stake', amount: -10, balanceAfter: 2940, game: 'blackjack', createdAt: now + 2000 },
      { id: 'r2', kind: 'return', amount: 20, balanceAfter: 2960, game: 'blackjack', createdAt: now + 3000 },
    ]

    const hit5x = DAILY_MISSIONS.find((m) => m.id === 'hit-5x-multiplier')!
    const hit15x = WEEKLY_MISSIONS.find((m) => m.id === 'weekly-hit-15x')!
    const hit35x = LIFETIME_MISSIONS.find((m) => m.id === 'life-hit-35x')!
    expect(evaluateMissionProgress(hit5x, rounds, now).ready).toBe(true)
    expect(evaluateMissionProgress(hit15x, rounds, now).ready).toBe(true)
    expect(evaluateMissionProgress(hit35x, rounds, now).ready).toBe(true)
  })

  it('enforces Weekly (ISO week) and Lifetime (permanent) mission claims plus claimAllMissions', () => {
    const monW1 = Date.UTC(2027, 0, 4, 10, 0, 0)
    const friW1 = Date.UTC(2027, 0, 8, 10, 0, 0)
    const monW2 = Date.UTC(2027, 0, 11, 10, 0, 0)

    expect(getIsoWeekKey(monW1)).toBe('2027-W01')
    expect(getIsoWeekKey(friW1)).toBe('2027-W01')
    expect(getIsoWeekKey(monW2)).toBe('2027-W02')

    const w1 = progressionStore.getState().claimTrackedMission('weekly', 'weekly-hit-15x', 1_500, monW1)
    expect(w1.ok).toBe(true)
    expect(progressionStore.getState().claimedWeeklyMissions['weekly-hit-15x']).toBe('2027-W01')

    // Duplicate same ISO week fails
    expect(progressionStore.getState().claimTrackedMission('weekly', 'weekly-hit-15x', 1_500, friW1).ok).toBe(false)
    // Next ISO week succeeds
    expect(progressionStore.getState().claimTrackedMission('weekly', 'weekly-hit-15x', 1_500, monW2).ok).toBe(true)

    // Lifetime milestone is permanently one-time
    const life1 = progressionStore.getState().claimTrackedMission('lifetime', 'life-hit-35x', 2_500, monW1)
    expect(life1.ok).toBe(true)
    expect(progressionStore.getState().claimTrackedMission('lifetime', 'life-hit-35x', 2_500, monW2).ok).toBe(false)

    // claimAllMissions aggregates unclaimed items across tracks and skips already claimed
    const balBefore = walletStore.getState().balance
    const batch = progressionStore.getState().claimAllMissions(
      [
        { track: 'daily', id: 'spin-10-slots', rewardGc: 300 },
        { track: 'weekly', id: 'weekly-hit-15x', rewardGc: 1_500 }, // already claimed in W02
        { track: 'weekly', id: 'weekly-5-games', rewardGc: 1_000 },
        { track: 'lifetime', id: 'life-hit-35x', rewardGc: 2_500 }, // already claimed
        { track: 'lifetime', id: 'life-10-games', rewardGc: 1_500 },
      ],
      monW2,
    )
    expect(batch.ok).toBe(true)
    expect(batch.claimedCount).toBe(3)
    expect(batch.totalGc).toBe(2_800)
    expect(walletStore.getState().balance).toBe(balBefore + 2_800)
  })

  it('advances 7-day practice streak across consecutive days, resets on missed day, and wraps after Day 7', () => {
    const dayMs = 24 * 60 * 60 * 1000
    const start = Date.UTC(2027, 1, 1, 12, 0, 0)

    expect(canClaimDailyStreak(null, start)).toBe(true)

    // Claim Days 1 through 7 consecutively
    let expectedTotal = 0
    for (let i = 0; i < 7; i += 1) {
      const ts = start + i * dayMs
      const res = progressionStore.getState().claimDailyStreak(ts)
      expect(res.ok).toBe(true)
      expect(res.streakDay).toBe(i + 1)
      expect(res.amountGc).toBe(DAILY_STREAK_REWARDS[i])
      expectedTotal += DAILY_STREAK_REWARDS[i]

      // Same-day duplicate claim blocked
      expect(canClaimDailyStreak(progressionStore.getState().lastStreakClaimDay, ts)).toBe(false)
      expect(progressionStore.getState().claimDailyStreak(ts + 3_600_000).ok).toBe(false)
    }

    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + expectedTotal)
    expect(progressionStore.getState().activeChestReward?.gcReward).toBe(2_500)

    // Day 8 consecutive wraps cleanly back to Day 1 (+250 GC)
    const day8 = progressionStore.getState().claimDailyStreak(start + 7 * dayMs)
    expect(day8.ok).toBe(true)
    expect(day8.streakDay).toBe(1)
    expect(day8.amountGc).toBe(DAILY_STREAK_REWARDS[0])

    // Claim Day 2 on Day 9
    const day9 = progressionStore.getState().claimDailyStreak(start + 8 * dayMs)
    expect(day9.ok).toBe(true)
    expect(day9.streakDay).toBe(2)

    // Miss Day 10, return on Day 11 -> resets to Day 1
    const day11 = progressionStore.getState().claimDailyStreak(start + 10 * dayMs)
    expect(day11.ok).toBe(true)
    expect(day11.streakDay).toBe(1)
    expect(day11.amountGc).toBe(DAILY_STREAK_REWARDS[0])
  })

  it('records milestone wins (Mega/Super/Epic) with dedupe, bonus GC credit, bonusVipXp, relics, and storage persistence', () => {
    // Sub-mega wins (<35x) do not mint relics or milestone bonus drops
    const bigOnly = progressionStore.getState().recordMilestoneWin({
      roundKey: 'r-big-1',
      gameSlug: 'crash',
      gameTitle: 'Crash',
      multiplier: 20,
      payoutGc: 200,
    })
    expect(bigOnly.awarded).toBe(false)
    expect(bigOnly.relic).toBeNull()

    // Mega win (35x+): +150 GC, +150 VIP XP, Golden Crown relic
    const mega = progressionStore.getState().recordMilestoneWin({
      roundKey: 'r-mega-1',
      gameSlug: 'crash',
      gameTitle: 'Crash',
      multiplier: 42.5,
      payoutGc: 425,
    })
    expect(mega.awarded).toBe(true)
    expect(mega.bonusGc).toBe(150)
    expect(mega.bonusVipXp).toBe(150)
    expect(mega.relic?.tier).toBe('mega')
    expect(mega.relic?.relicTitle).toBe('Golden Crown')
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 150)
    expect(progressionStore.getState().bonusVipXp).toBe(150)
    expect(progressionStore.getState().unlockedRelics).toHaveLength(1)
    expect(progressionStore.getState().pendingToasts.some((t) => t.kind === 'relic')).toBe(true)

    // Duplicate roundKey must be rejected cleanly
    const dup = progressionStore.getState().recordMilestoneWin({
      roundKey: 'r-mega-1',
      gameSlug: 'crash',
      gameTitle: 'Crash',
      multiplier: 42.5,
      payoutGc: 425,
    })
    expect(dup.awarded).toBe(false)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 150)

    // Epic win (150x+): +1,000 GC, +1,200 VIP XP, Imperial Sovereign relic
    const epic = progressionStore.getState().recordMilestoneWin({
      roundKey: 'r-epic-1',
      gameSlug: 'slots',
      gameTitle: 'Olympus Storm',
      multiplier: 180,
      payoutGc: 1_800,
    })
    expect(epic.awarded).toBe(true)
    expect(epic.bonusGc).toBe(1_000)
    expect(epic.bonusVipXp).toBe(1_200)
    expect(epic.relic?.tier).toBe('epic')
    expect(epic.relic?.relicTitle).toBe('Imperial Sovereign')
    expect(progressionStore.getState().bonusVipXp).toBe(1_350)
    expect(progressionStore.getState().unlockedRelics).toHaveLength(2)

    // Verify writeStorage persisted durable fields and excluded transient modal/toast state
    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(persisted).not.toBeNull()
    expect(persisted?.bonusVipXp).toBe(1_350)
    expect(Array.isArray(persisted?.unlockedRelics)).toBe(true)
    expect((persisted?.unlockedRelics as unknown[]).length).toBe(2)
    expect(persisted?.activeChestReward).toBeUndefined()
    expect(persisted?.pendingToasts).toBeUndefined()
  })
})
