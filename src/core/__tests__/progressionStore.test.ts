import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readStorage, writeStorage } from '../../utils/storage.js'
import { oddsModeStore } from '../oddsModeStore'
import { STARTING_BALANCE, walletStore } from '../walletStore'
import type { LedgerEntry } from '../types'
import {
  COSMETIC_CATALOG,
  DAILY_MISSIONS,
  DAILY_RELOAD_COOLDOWN_MS,
  DAILY_RELOAD_GC,
  DAILY_STREAK_REWARDS,
  DEFAULT_EQUIPPED_COSMETICS,
  GAME_MASTERY_TIERS,
  LIFETIME_MISSIONS,
  MASTERY_BADGES,
  MAX_RAKEBACK_CLAIM_GC,
  MONTHLY_BOOST_COOLDOWN_MS,
  PRACTICE_RAIN_COOLDOWN_MS,
  PRACTICE_RAIN_GC,
  PROGRESSION_STORAGE_KEY,
  SOLO_BOSS_CHAPTERS,
  VIP_TIERS,
  WEEKLY_BOOST_COOLDOWN_MS,
  WEEKLY_MISSIONS,
  canClaimDailyStreak,
  computeCareerAnalytics,
  computeGameMastery,
  computeMonthlyBoostGc,
  computePendingRakeback,
  computeWeeklyBoostGc,
  evaluateAllBossChapters,
  evaluateBadgeProgress,
  evaluateBossChapterProgress,
  evaluateMissionProgress,
  evaluatePrestigeAscension,
  formatCompactGc,
  formatPracticeRainCountdown,
  getCosmeticsBySlot,
  getIsoWeekKey,
  getMissionScaleForVolume,
  getMonthlyBoostRemainingMs,
  getPrestigeAscensionRequirement,
  getPrestigePerks,
  getPrestigeTierDef,
  getScaledMission,
  getVipProgress,
  getVipTierForWagered,
  getWeeklyBoostRemainingMs,
  makeMasteryCrateId,
  progressionStore,
  toRomanNumeral,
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

  it('resolves exact VIP tiers across the 16-tier Bronze → Obsidian V ladder (including bonusVipXp)', () => {
    expect(VIP_TIERS).toHaveLength(16)
    expect(VIP_TIERS.map((t) => t.id)).toEqual([
      'bronze',
      'silver',
      'gold',
      'platinum',
      'platinum-2',
      'platinum-3',
      'diamond',
      'diamond-2',
      'diamond-3',
      'diamond-4',
      'diamond-5',
      'obsidian-1',
      'obsidian-2',
      'obsidian-3',
      'obsidian-4',
      'obsidian-5',
    ])
    expect(getVipTierForWagered(0).id).toBe('bronze')
    expect(getVipTierForWagered(2_499.99).id).toBe('bronze')
    expect(getVipTierForWagered(2_500).id).toBe('silver')
    expect(getVipTierForWagered(2_000, 500).id).toBe('silver')
    expect(getVipTierForWagered(15_000).id).toBe('gold')
    expect(getVipTierForWagered(75_000).id).toBe('platinum')
    expect(getVipTierForWagered(200_000).id).toBe('platinum-2')
    expect(getVipTierForWagered(500_000).id).toBe('platinum-3')
    expect(getVipTierForWagered(1_000_000).id).toBe('diamond')
    expect(getVipTierForWagered(2_500_000).id).toBe('diamond-2')
    expect(getVipTierForWagered(5_000_000).id).toBe('diamond-3')
    expect(getVipTierForWagered(10_000_000).id).toBe('diamond-4')
    expect(getVipTierForWagered(25_000_000).id).toBe('diamond-5')
    expect(getVipTierForWagered(50_000_000).id).toBe('obsidian-1')
    expect(getVipTierForWagered(100_000_000).id).toBe('obsidian-2')
    expect(getVipTierForWagered(250_000_000).id).toBe('obsidian-3')
    expect(getVipTierForWagered(500_000_000).id).toBe('obsidian-4')
    expect(getVipTierForWagered(1_000_000_000).id).toBe('obsidian-5')
  })

  it('resolves infinite Apex Prestige ★1, ★3, ★10 tiers and never hits a dead end in getVipProgress', () => {
    const midBronze = getVipProgress(1_250)
    expect(midBronze.current.id).toBe('bronze')
    expect(midBronze.next.id).toBe('silver')
    expect(midBronze.nextTier.id).toBe('silver')
    expect(midBronze.prestigeLevel).toBe(0)
    expect(midBronze.progressPct).toBe(50)
    expect(midBronze.remainingGc).toBe(1_250)
    expect(midBronze.remainingToNextGc).toBe(1_250)

    const withBonusXp = getVipProgress(1_000, 250)
    expect(withBonusXp.progressPct).toBe(50)
    expect(withBonusXp.remainingGc).toBe(1_250)

    // 9.58M GC high-roller sits in Diamond III heading toward Diamond IV (10M)
    const highRoller = getVipProgress(9_580_000)
    expect(highRoller.current.id).toBe('diamond-3')
    expect(highRoller.next.id).toBe('diamond-4')
    expect(highRoller.remainingGc).toBe(420_000)
    expect(highRoller.progressPct).toBe(91.6)

    // Obsidian V (1B) progresses seamlessly into Apex Prestige ★1 (2B)
    const obs5 = getVipProgress(1_500_000_000)
    expect(obs5.current.id).toBe('obsidian-5')
    expect(obs5.prestigeLevel).toBe(0)
    expect(obs5.next.id).toBe('prestige-1')
    expect(obs5.next.name).toBe('Apex Prestige ★1')
    expect(obs5.progressPct).toBe(50)
    expect(obs5.remainingGc).toBe(500_000_000)

    // Apex Prestige ★1 (2B)
    const p1 = getVipProgress(2_000_000_000)
    expect(p1.current.id).toBe('prestige-1')
    expect(p1.current.name).toBe('Apex Prestige ★1')
    expect(p1.current.rakebackRate).toBe(0.25)
    expect(p1.current.dailyReloadGc).toBe(2_500_000)
    expect(p1.current.levelUpBonusGc).toBe(45_000_000)
    expect(p1.prestigeLevel).toBe(1)
    expect(p1.next.id).toBe('prestige-2')
    expect(p1.progressPct).toBe(0)
    expect(p1.remainingGc).toBe(1_000_000_000)

    // Apex Prestige ★3 (4.5B -> halfway to ★4)
    const p3 = getVipProgress(4_500_000_000)
    expect(p3.current.id).toBe('prestige-3')
    expect(p3.current.dailyReloadGc).toBe(3_500_000)
    expect(p3.current.levelUpBonusGc).toBe(65_000_000)
    expect(p3.prestigeLevel).toBe(3)
    expect(p3.next.id).toBe('prestige-4')
    expect(p3.progressPct).toBe(50)
    expect(p3.remainingGc).toBe(500_000_000)

    // Apex Prestige ★10 (11B -> ★11)
    const p10 = getVipProgress(11_000_000_000)
    expect(p10.current.id).toBe('prestige-10')
    expect(p10.current.name).toBe('Apex Prestige ★10')
    expect(p10.current.dailyReloadGc).toBe(7_000_000)
    expect(p10.current.levelUpBonusGc).toBe(135_000_000)
    expect(p10.prestigeLevel).toBe(10)
    expect(p10.next.id).toBe('prestige-11')
    expect(p10.progressPct).toBe(0)
    expect(p10.remainingToNextGc).toBe(1_000_000_000)
  })

  it('calculates uncapped virtual practice rakeback (5%–25%) including 10M+ GC high-roller volume', () => {
    expect(MAX_RAKEBACK_CLAIM_GC).toBe(Number.MAX_SAFE_INTEGER)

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

    // Uncapped 10,000,000 GC volume (Diamond IV -> 18% = 1,800,000 GC, never capped at 25,000!)
    const diamond4 = computePendingRakeback(10_000_000, 0)
    expect(diamond4.tier.id).toBe('diamond-4')
    expect(diamond4.rate).toBe(0.18)
    expect(diamond4.rakebackGc).toBe(1_800_000)

    // Uncapped 2,000,000,000 GC volume (Apex Prestige ★1 -> 25% = 500,000,000 GC!)
    const prestige1 = computePendingRakeback(2_000_000_000, 0)
    expect(prestige1.tier.id).toBe('prestige-1')
    expect(prestige1.rate).toBe(0.25)
    expect(prestige1.rakebackGc).toBe(500_000_000)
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

  it('gates Practice Vault Drop (+250 GC) with a strict 10-minute cooldown and formats mm:ss countdown', () => {
    expect(PRACTICE_RAIN_COOLDOWN_MS).toBe(10 * 60 * 1000)
    expect(formatPracticeRainCountdown(0)).toBe('00:00')
    expect(formatPracticeRainCountdown(582_000)).toBe('09:42')
    expect(formatPracticeRainCountdown(600_000)).toBe('10:00')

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

  it('exposes complete Daily (6), Weekly (5), and Lifetime (15) mission catalogs and evaluates high-roller progress', () => {
    expect(DAILY_MISSIONS).toHaveLength(6)
    expect(WEEKLY_MISSIONS).toHaveLength(5)
    expect(LIFETIME_MISSIONS).toHaveLength(15)

    const now = Date.UTC(2027, 0, 6, 15, 0, 0)
    const rounds: LedgerEntry[] = [
      { id: 's1', kind: 'stake', amount: -50, balanceAfter: 950, game: 'slots', createdAt: now },
      { id: 'r1', kind: 'return', amount: 2_000, balanceAfter: 2950, game: 'slots', createdAt: now + 1000, meta: { multiplier: 40 } },
      { id: 's2', kind: 'stake', amount: -10, balanceAfter: 2940, game: 'blackjack', createdAt: now + 2000 },
      { id: 'r2', kind: 'return', amount: 20, balanceAfter: 2960, game: 'blackjack', createdAt: now + 3000 },
      { id: 's3', kind: 'stake', amount: -100, balanceAfter: 2860, game: 'limbo', createdAt: now + 4000 },
      { id: 'r3', kind: 'return', amount: 120_000, balanceAfter: 122860, game: 'limbo', createdAt: now + 5000, meta: { multiplier: 1200 } },
    ]

    const hit5x = DAILY_MISSIONS.find((m) => m.id === 'hit-5x-multiplier')!
    const hit15x = WEEKLY_MISSIONS.find((m) => m.id === 'weekly-hit-15x')!
    const hit35x = LIFETIME_MISSIONS.find((m) => m.id === 'life-hit-35x')!
    const hit100x = LIFETIME_MISSIONS.find((m) => m.id === 'life-hit-100x')!
    const hit500x = LIFETIME_MISSIONS.find((m) => m.id === 'life-hit-500x')!
    const hit1000x = LIFETIME_MISSIONS.find((m) => m.id === 'life-hit-1000x')!
    const vol10m = LIFETIME_MISSIONS.find((m) => m.id === 'life-volume-10m')!
    const vol5b = LIFETIME_MISSIONS.find((m) => m.id === 'life-volume-5b')!

    expect(evaluateMissionProgress(hit5x, rounds, now).ready).toBe(true)
    expect(evaluateMissionProgress(hit15x, rounds, now).ready).toBe(true)
    expect(evaluateMissionProgress(hit35x, rounds, now).ready).toBe(true)
    expect(evaluateMissionProgress(hit100x, rounds, now).ready).toBe(true)
    expect(evaluateMissionProgress(hit500x, rounds, now).ready).toBe(true)
    expect(evaluateMissionProgress(hit1000x, rounds, now).ready).toBe(true)
    expect(evaluateMissionProgress(vol10m, rounds, now, { totalWagered: 12_000_000 }).ready).toBe(true)
    expect(evaluateMissionProgress(vol5b, rounds, now, { totalWagered: 12_000_000 }).ready).toBe(false)
    expect(evaluateMissionProgress(vol5b, rounds, now, { totalWagered: 5_000_000_000 }).ready).toBe(true)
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

  it('exposes all 8 permanent MASTERY_BADGES and evaluates progress accurately', () => {
    expect(MASTERY_BADGES).toHaveLength(8)
    expect(MASTERY_BADGES.map((b) => b.id)).toEqual([
      'first-big-win',
      'first-mega-win',
      'century-club',
      'bonus-hunter',
      'slot-explorer',
      'table-strategist',
      'streak-champion',
      'relic-collector',
    ])

    const now = Date.UTC(2027, 2, 10, 12, 0, 0)
    const rounds: LedgerEntry[] = []
    const slotTemplates = ['vault-rush', 'river-catcher', 'dust-rail', 'storm-banner', 'gates-ascent'] as const
    // 5 distinct slots via SlotsGame templateId metadata
    slotTemplates.forEach((templateId, i) => {
      rounds.push({ id: `sl-s-${i}`, kind: 'stake', amount: -10, balanceAfter: 990, game: 'slots', createdAt: now + i * 20 })
      rounds.push({
        id: `sl-r-${i}`,
        kind: 'return',
        amount: 20,
        balanceAfter: 1010,
        game: 'slots',
        createdAt: now + i * 20 + 10,
        meta: { templateId },
      })
    })
    // 10 winning table rounds
    for (let i = 0; i < 10; i += 1) {
      rounds.push({ id: `tb-s-${i}`, kind: 'stake', amount: -10, balanceAfter: 1000, game: 'blackjack', createdAt: now + 500 + i * 20 })
      rounds.push({ id: `tb-r-${i}`, kind: 'return', amount: 20, balanceAfter: 1020, game: 'blackjack', createdAt: now + 500 + i * 20 + 10 })
    }
    // 85 additional settled rounds (reaching 100 total) including a 120x hit
    for (let i = 0; i < 85; i += 1) {
      const mult = i === 0 ? 120 : 1
      rounds.push({ id: `ex-s-${i}`, kind: 'stake', amount: -10, balanceAfter: 1000, game: 'crash', createdAt: now + 2000 + i * 20 })
      rounds.push({
        id: `ex-r-${i}`,
        kind: 'return',
        amount: 10 * mult,
        balanceAfter: 1000 + 10 * mult,
        game: 'crash',
        createdAt: now + 2000 + i * 20 + 10,
        meta: { multiplier: mult },
      })
    }

    const byId = Object.fromEntries(MASTERY_BADGES.map((b) => [b.id, b]))
    const ctx = { rounds, totalStreakClaims: 3, unlockedRelicsCount: 3 }

    expect(evaluateBadgeProgress(byId['first-big-win'], ctx)).toEqual({ current: 1, target: 1, pct: 100, unlocked: true })
    expect(evaluateBadgeProgress(byId['first-mega-win'], ctx)).toEqual({ current: 1, target: 1, pct: 100, unlocked: true })
    expect(evaluateBadgeProgress(byId['century-club'], ctx)).toEqual({ current: 1, target: 1, pct: 100, unlocked: true })
    expect(evaluateBadgeProgress(byId['bonus-hunter'], ctx)).toEqual({ current: 100, target: 100, pct: 100, unlocked: true })
    expect(evaluateBadgeProgress(byId['slot-explorer'], ctx)).toEqual({ current: 5, target: 5, pct: 100, unlocked: true })
    expect(evaluateBadgeProgress(byId['table-strategist'], ctx)).toEqual({ current: 10, target: 10, pct: 100, unlocked: true })
    expect(evaluateBadgeProgress(byId['streak-champion'], ctx)).toEqual({ current: 3, target: 3, pct: 100, unlocked: true })
    expect(evaluateBadgeProgress(byId['relic-collector'], ctx)).toEqual({ current: 3, target: 3, pct: 100, unlocked: true })

    // Partial progress check
    const partial = evaluateBadgeProgress(byId['bonus-hunter'], { rounds: rounds.slice(0, 40) })
    expect(partial.current).toBe(20)
    expect(partial.pct).toBe(20)
    expect(partial.unlocked).toBe(false)
  })

  it('claims mastery badges once with GC + VIP XP credit and opens multiplier chest for >= 600 GC', () => {
    // Sub-600 GC badge: credits GC + VIP XP, does not open chest modal
    const small = progressionStore.getState().claimBadge('first-big-win', 300, 50)
    expect(small.ok).toBe(true)
    expect(small.amountGc).toBe(300)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 300)
    expect(progressionStore.getState().bonusVipXp).toBe(50)
    expect(progressionStore.getState().claimedBadges).toEqual(['first-big-win'])
    expect(progressionStore.getState().activeChestReward).toBeNull()

    // Duplicate badge claim rejected
    const dup = progressionStore.getState().claimBadge('first-big-win', 300, 50)
    expect(dup.ok).toBe(false)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 300)

    // >= 600 GC badge: credits GC + VIP XP and opens chest modal with allowMultiplierSpin: true
    const mega = progressionStore.getState().claimBadge('first-mega-win', 750, 150)
    expect(mega.ok).toBe(true)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 1_050)
    expect(progressionStore.getState().bonusVipXp).toBe(200)
    expect(progressionStore.getState().activeChestReward?.gcReward).toBe(750)
    expect(progressionStore.getState().activeChestReward?.vipXpReward).toBe(150)
    expect(progressionStore.getState().activeChestReward?.allowMultiplierSpin).toBe(true)
  })

  it('applies chest spin boosts (1x, 1.5x, 2x, 3x) with chestId dedupe, cap at 40, and storage persistence', () => {
    const startBal = walletStore.getState().balance

    // 1.5x boost on 1,000 GC + 200 XP -> +500 GC, +100 XP
    const boost15 = progressionStore.getState().applyChestSpinBoost('chest-15', 1.5, 1_000, 200)
    expect(boost15).toEqual({ applied: true, extraGc: 500, extraVipXp: 100 })
    expect(walletStore.getState().balance).toBe(startBal + 500)
    expect(progressionStore.getState().bonusVipXp).toBe(100)

    // Duplicate chestId rejected
    const dup = progressionStore.getState().applyChestSpinBoost('chest-15', 3, 1_000, 200)
    expect(dup).toEqual({ applied: false, extraGc: 0, extraVipXp: 0 })
    expect(walletStore.getState().balance).toBe(startBal + 500)

    // 2x boost on 750 GC + 150 XP -> +750 GC, +150 XP
    const boost2 = progressionStore.getState().applyChestSpinBoost('chest-2', 2, 750, 150)
    expect(boost2).toEqual({ applied: true, extraGc: 750, extraVipXp: 150 })
    expect(walletStore.getState().balance).toBe(startBal + 1_250)
    expect(progressionStore.getState().bonusVipXp).toBe(250)

    // 3x boost on 600 GC + 120 XP -> +1,200 GC, +240 XP
    const boost3 = progressionStore.getState().applyChestSpinBoost('chest-3', 3, 600, 120)
    expect(boost3).toEqual({ applied: true, extraGc: 1_200, extraVipXp: 240 })
    expect(walletStore.getState().balance).toBe(startBal + 2_450)
    expect(progressionStore.getState().bonusVipXp).toBe(490)

    // 1x spin records dedupe without adding extra GC/XP
    const boost1 = progressionStore.getState().applyChestSpinBoost('chest-1', 1, 500, 100)
    expect(boost1).toEqual({ applied: true, extraGc: 0, extraVipXp: 0 })
    expect(progressionStore.getState().applyChestSpinBoost('chest-1', 3, 500, 100).applied).toBe(false)

    // Cap boostedChestIds at 40
    for (let i = 0; i < 45; i += 1) {
      progressionStore.getState().applyChestSpinBoost(`cap-chest-${i}`, 1, 100, 0)
    }
    expect(progressionStore.getState().boostedChestIds).toHaveLength(40)

    // Verify writeStorage round-trip persistence for claimedBadges + boostedChestIds
    progressionStore.getState().claimBadge('century-club', 1_500, 300)
    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(persisted).not.toBeNull()
    expect(persisted?.claimedBadges).toEqual(['century-club'])
    expect(Array.isArray(persisted?.boostedChestIds)).toBe(true)
    expect((persisted?.boostedChestIds as string[]).length).toBe(40)

    // Ensure writeStorage round-trip works explicitly with persisted payload
    writeStorage(PROGRESSION_STORAGE_KEY, persisted)
    const roundTripped = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(roundTripped?.claimedBadges).toEqual(['century-club'])
    expect((roundTripped?.boostedChestIds as string[]).length).toBe(40)
  })

  it('enables allowMultiplierSpin on Day 5 & Day 7 streak chests and Gold/Platinum/Diamond VIP chests', () => {
    const dayMs = 24 * 60 * 60 * 1000
    const start = Date.UTC(2027, 3, 1, 12, 0, 0)

    for (let i = 0; i < 7; i += 1) {
      progressionStore.getState().claimDailyStreak(start + i * dayMs)
      const chest = progressionStore.getState().activeChestReward
      if (i + 1 === 5 || i + 1 === 7) {
        expect(chest?.allowMultiplierSpin).toBe(true)
      } else {
        expect(chest?.allowMultiplierSpin).toBeUndefined()
      }
    }

    walletStore.setState({ totalWagered: 2_000_000_000 })
    progressionStore.getState().claimTierBonus('bronze', start)
    expect(progressionStore.getState().activeChestReward?.allowMultiplierSpin).toBeUndefined()

    progressionStore.getState().claimTierBonus('silver', start + 1)
    expect(progressionStore.getState().activeChestReward?.allowMultiplierSpin).toBeUndefined()

    progressionStore.getState().claimTierBonus('gold', start + 2)
    expect(progressionStore.getState().activeChestReward?.allowMultiplierSpin).toBe(true)

    progressionStore.getState().claimTierBonus('platinum', start + 3)
    expect(progressionStore.getState().activeChestReward?.allowMultiplierSpin).toBe(true)

    progressionStore.getState().claimTierBonus('diamond', start + 4)
    expect(progressionStore.getState().activeChestReward?.allowMultiplierSpin).toBe(true)

    progressionStore.getState().claimTierBonus('prestige-1', start + 5)
    expect(progressionStore.getState().activeChestReward?.allowMultiplierSpin).toBe(true)
    expect(progressionStore.getState().activeChestReward?.gcReward).toBe(45_000_000)
  })

  it('scales Daily Practice Reload by active VIP tier (Diamond III, Obsidian I, Apex Prestige ★1)', () => {
    const t0 = 1_710_000_000_000

    walletStore.setState({ totalWagered: 5_000_000 }) // Diamond III -> 60,000 GC reload
    const d3 = progressionStore.getState().claimDailyReload(t0)
    expect(d3.ok).toBe(true)
    expect(d3.amountGc).toBe(60_000)

    walletStore.setState({ totalWagered: 50_000_000 }) // Obsidian I -> 250,000 GC reload
    const obs1 = progressionStore.getState().claimDailyReload(t0 + DAILY_RELOAD_COOLDOWN_MS + 1)
    expect(obs1.ok).toBe(true)
    expect(obs1.amountGc).toBe(250_000)

    walletStore.setState({ totalWagered: 2_000_000_000 }) // Apex Prestige ★1 -> 2,500,000 GC reload
    const p1 = progressionStore.getState().claimDailyReload(t0 + 2 * DAILY_RELOAD_COOLDOWN_MS + 2)
    expect(p1.ok).toBe(true)
    expect(p1.amountGc).toBe(2_500_000)
  })

  it('enforces 7-day Weekly Boost and 30-day Monthly Boost payouts and cooldowns', () => {
    const t0 = 1_720_000_000_000
    walletStore.setState({ totalWagered: 5_000_000 }) // Diamond III: daily=60k, chest=200k

    // Weekly boost: 5 * 60,000 + 1% * (5,000,000 + 200,000) = 300,000 + 52,000 = 352,000 GC
    const previewWeekly = computeWeeklyBoostGc(5_000_000, 0)
    expect(previewWeekly.baseGc).toBe(300_000)
    expect(previewWeekly.milestoneBonusGc).toBe(52_000)
    expect(previewWeekly.amountGc).toBe(352_000)

    const bal0 = walletStore.getState().balance
    const w1 = progressionStore.getState().claimWeeklyBoost(t0)
    expect(w1.ok).toBe(true)
    expect(w1.amountGc).toBe(352_000)
    expect(walletStore.getState().balance).toBe(bal0 + 352_000)
    expect(getWeeklyBoostRemainingMs(progressionStore.getState().lastWeeklyBoostAt, t0 + 1_000)).toBe(
      WEEKLY_BOOST_COOLDOWN_MS - 1_000,
    )

    // Blocked before 7 days
    expect(progressionStore.getState().claimWeeklyBoost(t0 + WEEKLY_BOOST_COOLDOWN_MS - 1_000).ok).toBe(false)
    // Ready after 7 days
    expect(progressionStore.getState().claimWeeklyBoost(t0 + WEEKLY_BOOST_COOLDOWN_MS + 1).ok).toBe(true)

    // Monthly boost: 15 * 60,000 = 900,000 GC
    const previewMonthly = computeMonthlyBoostGc(5_000_000)
    expect(previewMonthly.amountGc).toBe(900_000)

    const balBeforeMonthly = walletStore.getState().balance
    const m1 = progressionStore.getState().claimMonthlyBoost(t0)
    expect(m1.ok).toBe(true)
    expect(m1.amountGc).toBe(900_000)
    expect(walletStore.getState().balance).toBe(balBeforeMonthly + 900_000)
    expect(getMonthlyBoostRemainingMs(progressionStore.getState().lastMonthlyBoostAt, t0 + 5_000)).toBe(
      MONTHLY_BOOST_COOLDOWN_MS - 5_000,
    )

    // Blocked before 30 days, ready after 30 days
    expect(progressionStore.getState().claimMonthlyBoost(t0 + MONTHLY_BOOST_COOLDOWN_MS - 1_000).ok).toBe(false)
    expect(progressionStore.getState().claimMonthlyBoost(t0 + MONTHLY_BOOST_COOLDOWN_MS + 1).ok).toBe(true)

    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(persisted?.lastWeeklyBoostAt).toBe(t0 + WEEKLY_BOOST_COOLDOWN_MS + 1)
    expect(persisted?.lastMonthlyBoostAt).toBe(t0 + MONTHLY_BOOST_COOLDOWN_MS + 1)
  })

  it('moves virtual GC cleanly into and out of VIP Practice Vault without distorting totalWagered', () => {
    const t0 = 1_730_000_000_000
    walletStore.setState({ balance: 10_000_000, totalWagered: 9_580_000 })

    // Invalid and overdraft locks rejected cleanly
    expect(progressionStore.getState().depositToVault(0, t0).ok).toBe(false)
    expect(progressionStore.getState().depositToVault(-500, t0).ok).toBe(false)
    expect(progressionStore.getState().depositToVault(10_000_001, t0).ok).toBe(false)

    // Lock 2.5M GC into Vault
    const lockRes = progressionStore.getState().depositToVault(2_500_000, t0)
    expect(lockRes).toEqual({ ok: true, amountGc: 2_500_000, vaultBalanceGc: 2_500_000 })
    expect(walletStore.getState().balance).toBe(7_500_000)
    expect(walletStore.getState().totalWagered).toBe(9_580_000) // unchanged!
    expect(progressionStore.getState().vaultBalanceGc).toBe(2_500_000)

    // Verify storage persistence
    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(persisted?.vaultBalanceGc).toBe(2_500_000)

    // Overdraft release rejected cleanly
    expect(progressionStore.getState().withdrawFromVault(3_000_000, t0 + 1).ok).toBe(false)

    // Release 1M GC back to bankroll
    const releaseRes = progressionStore.getState().withdrawFromVault(1_000_000, t0 + 2)
    expect(releaseRes).toEqual({ ok: true, amountGc: 1_000_000, vaultBalanceGc: 1_500_000 })
    expect(walletStore.getState().balance).toBe(8_500_000)
    expect(walletStore.getState().totalWagered).toBe(9_580_000)
    expect(progressionStore.getState().vaultBalanceGc).toBe(1_500_000)
  })

  it('claims all unlocked named and Apex Prestige chests in one click via claimAllTierBonuses', () => {
    const t0 = 1_740_000_000_000
    // Pre-claim bronze and silver to simulate existing player state
    walletStore.setState({ totalWagered: 3_000_000_000 }) // Unlocks all 16 named + prestige-1 + prestige-2
    progressionStore.getState().claimTierBonus('bronze', t0)
    progressionStore.getState().claimTierBonus('silver', t0 + 1)

    const balBefore = walletStore.getState().balance
    const expectedNamedRemaining = VIP_TIERS.slice(2).reduce((sum, t) => sum + t.levelUpBonusGc, 0)
    const expectedPrestige = getPrestigeTierDef(1).levelUpBonusGc + getPrestigeTierDef(2).levelUpBonusGc
    const expectedTotal = expectedNamedRemaining + expectedPrestige

    const bulk = progressionStore.getState().claimAllTierBonuses(t0 + 2)
    expect(bulk.ok).toBe(true)
    expect(bulk.claimedCount).toBe(16) // 14 remaining named + 2 prestige stars
    expect(bulk.totalGc).toBe(expectedTotal)
    expect(bulk.claimedIds).toContain('obsidian-5')
    expect(bulk.claimedIds).toContain('prestige-1')
    expect(bulk.claimedIds).toContain('prestige-2')
    expect(bulk.claimedIds).not.toContain('bronze')
    expect(walletStore.getState().balance).toBe(balBefore + expectedTotal)

    // Immediate second sweep claims nothing
    const again = progressionStore.getState().claimAllTierBonuses(t0 + 3)
    expect(again).toEqual({ ok: false, claimedCount: 0, totalGc: 0, claimedIds: [] })

    // Verify named + prestige tier IDs persist cleanly in storage
    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(Array.isArray(persisted?.claimedTierBonuses)).toBe(true)
    expect(persisted?.claimedTierBonuses).toContain('obsidian-5')
    expect(persisted?.claimedTierBonuses).toContain('prestige-1')
    expect(persisted?.claimedTierBonuses).toContain('prestige-2')
  })

  it('scales Daily & Weekly missions via getMissionScaleForVolume and getScaledMission', () => {
    expect(getMissionScaleForVolume(0)).toBe(1)
    expect(getMissionScaleForVolume(14_999)).toBe(1)
    expect(getMissionScaleForVolume(15_000)).toBe(3)
    expect(getMissionScaleForVolume(200_000)).toBe(10)
    expect(getMissionScaleForVolume(1_000_000)).toBe(25)
    expect(getMissionScaleForVolume(9_580_000)).toBe(25)
    expect(getMissionScaleForVolume(10_000_000)).toBe(100)
    expect(getMissionScaleForVolume(100_000_000)).toBe(250)
    expect(getMissionScaleForVolume(1_000_000_000)).toBe(1_000)

    const spinSlots = DAILY_MISSIONS.find((m) => m.id === 'spin-10-slots')!
    const wagerDaily = DAILY_MISSIONS.find((m) => m.id === 'wager-1000-gc')!
    const life1m = LIFETIME_MISSIONS.find((m) => m.id === 'life-volume-1m')!

    // At 9.58M GC (25x Diamond scale): count target stays 10, reward scales 300 -> 7,500 GC!
    const scaledSpin = getScaledMission(spinSlots, 9_580_000)
    expect(scaledSpin.target).toBe(10)
    expect(scaledSpin.rewardGc).toBe(7_500)

    // GC-wagered mission scales both target (1,000 -> 25,000) and reward (600 -> 15,000)!
    const scaledWager = getScaledMission(wagerDaily, 9_580_000)
    expect(scaledWager.target).toBe(25_000)
    expect(scaledWager.rewardGc).toBe(15_000)
    expect(scaledWager.title).toContain('25K')

    // Lifetime missions never get double-scaled
    expect(getScaledMission(life1m, 2_000_000_000)).toBe(life1m)

    // Compact smart GC formatter sanity check
    expect(formatCompactGc(9_580_000)).toBe('9.58M GC')
    expect(formatCompactGc(11_450_000, false)).toBe('11.45M')
    expect(formatCompactGc(1_000_000_000)).toBe('1B GC')
    expect(formatCompactGc(500)).toBe('500 GC')
  })

  it('computes Prestige Ascension perks (+5% XP, +2% Rakeback Boost per rank), enforces thresholds, and preserves all career stats non-destructively', () => {
    expect(toRomanNumeral(1)).toBe('I')
    expect(toRomanNumeral(4)).toBe('IV')
    expect(toRomanNumeral(9)).toBe('IX')
    expect(toRomanNumeral(12)).toBe('XII')
    expect(toRomanNumeral(4000)).toBe('#4,000')

    const p0 = getPrestigePerks(0)
    expect(p0.xpMultiplier).toBe(1)
    expect(p0.rakebackBoostRate).toBe(0)

    const p3 = getPrestigePerks(3)
    expect(p3.label).toBe('Prestige III')
    expect(p3.xpMultiplier).toBe(1.15)
    expect(p3.xpBonusPct).toBe(15)
    expect(p3.rakebackBoostRate).toBe(0.06)
    expect(p3.rakebackBoostPct).toBe(6)

    // Unlimited scaling past Rank 10
    const req12 = getPrestigeAscensionRequirement(12)
    expect(req12.nextRoman).toBe('XII')
    expect(req12.minWagered).toBe(2_000_000_000)

    // Bronze LV 1 cannot ascend yet
    const blocked = progressionStore.getState().ascendPrestige(1_750_000_000_000)
    expect(blocked.ok).toBe(false)
    expect(progressionStore.getState().prestigeRank).toBe(0)

    // Prepare rich career state at Silver (2,500 GC)
    const t0 = 1_750_000_000_000
    const sampleHistory: LedgerEntry[] = [
      { id: 'ps1', kind: 'stake', amount: -500, balanceAfter: 2500, game: 'mines', createdAt: t0 },
      { id: 'pr1', kind: 'return', amount: 1_500, balanceAfter: 4000, game: 'mines', createdAt: t0 + 100, meta: { multiplier: 3 } },
    ]
    walletStore.setState({
      balance: 5_000,
      totalWagered: 2_500,
      totalWon: 3_000,
      level: 11,
      history: sampleHistory,
      bestMultiplierByGame: { mines: 3 },
    })
    progressionStore.getState().depositToVault(1_000, t0 + 200)
    progressionStore.getState().claimBadge('first-big-win', 300, 100)
    progressionStore.getState().equipCosmetic('cabinetGlow', 'cyber-katana-cyan')

    const eval1 = evaluatePrestigeAscension(2_600, 11, 0)
    expect(eval1.canAscend).toBe(true)
    expect(eval1.requirement.nextRank).toBe(1)

    const balBefore = walletStore.getState().balance
    const ascend1 = progressionStore.getState().ascendPrestige(t0 + 500)
    expect(ascend1.ok).toBe(true)
    expect(ascend1.newRank).toBe(1)
    expect(ascend1.tributeGc).toBe(2_500)
    expect(ascend1.perks.label).toBe('Prestige I')
    expect(ascend1.perks.xpMultiplier).toBe(1.05)
    expect(ascend1.perks.rakebackBoostRate).toBe(0.02)
    expect(walletStore.getState().balance).toBe(balBefore + 2_500)

    // Non-destructive verification: ALL stats, vault, badges, cosmetics, history stay intact!
    expect(walletStore.getState().totalWagered).toBe(2_500)
    expect(walletStore.getState().bestMultiplierByGame.mines).toBe(3)
    expect(progressionStore.getState().vaultBalanceGc).toBe(1_000)
    expect(progressionStore.getState().claimedBadges).toContain('first-big-win')
    expect(progressionStore.getState().equippedCosmetics.cabinetGlow).toBe('cyber-katana-cyan')

    // Rakeback boost applies permanently (+2% on Silver 7.5% -> 9.5%!)
    const rbBoosted = computePendingRakeback(2_500, 0, 100, 1)
    expect(rbBoosted.baseRate).toBe(0.075)
    expect(rbBoosted.prestigeBoostRate).toBe(0.02)
    expect(rbBoosted.rate).toBe(0.095)
    expect(rbBoosted.rakebackGc).toBe(237.5)

    // XP Multiplier (+5% at Prestige I) applies to subsequent XP awards
    const xpBefore = progressionStore.getState().bonusVipXp
    progressionStore.getState().claimBadge('bonus-hunter', 500, 100)
    expect(progressionStore.getState().bonusVipXp).toBe(xpBefore + 105)

    // Cannot immediately ascend to Prestige II until Gold (15,000 GC) or LV 50
    expect(progressionStore.getState().ascendPrestige(t0 + 600).ok).toBe(false)

    // Reach Gold (15,000 GC) -> Prestige II unlocks
    walletStore.setState({ totalWagered: 15_000 })
    const ascend2 = progressionStore.getState().ascendPrestige(t0 + 700)
    expect(ascend2.ok).toBe(true)
    expect(ascend2.newRank).toBe(2)
    expect(ascend2.perks.xpMultiplier).toBe(1.1)
    expect(ascend2.perks.rakebackBoostRate).toBe(0.04)

    // Persisted cleanly via writeStorage
    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(persisted?.prestigeRank).toBe(2)
    expect(persisted?.lastPrestigeAscendedAt).toBe(t0 + 700)
  })

  it('enforces Cosmetic unlock/equip rules and applies CSS custom properties to document.documentElement', () => {
    expect(getCosmeticsBySlot('cabinetGlow')).toHaveLength(5)
    expect(getCosmeticsBySlot('tableFelt')).toHaveLength(4)
    expect(getCosmeticsBySlot('profileAura')).toHaveLength(5)
    expect(COSMETIC_CATALOG).toHaveLength(14)

    const cssProps = new Map<string, string>()
    const dataset: Record<string, string> = {}
    vi.stubGlobal('document', {
      documentElement: {
        style: {
          setProperty: (k: string, v: string) => {
            cssProps.set(k, v)
          },
        },
        dataset,
      },
    })

    // Defaults start equipped
    expect(progressionStore.getState().equippedCosmetics).toEqual(DEFAULT_EQUIPPED_COSMETICS)

    // Locked cosmetics fail cleanly
    expect(progressionStore.getState().equipCosmetic('cabinetGlow', 'celestial-gold').ok).toBe(false)
    expect(progressionStore.getState().equipCosmetic('tableFelt', 'macau-ruby').ok).toBe(false)
    expect(progressionStore.getState().equipCosmetic('profileAura', 'sovereign-crown').ok).toBe(false)
    // Slot mismatch rejected
    expect(progressionStore.getState().equipCosmetic('cabinetGlow', 'emerald-casino').ok).toBe(false)

    // Unlock via Silver VIP tier -> Cyber Katana Cyan + Midnight Sapphire + Starlight Halo
    walletStore.setState({ totalWagered: 2_500 })
    expect(progressionStore.getState().equipCosmetic('cabinetGlow', 'cyber-katana-cyan').ok).toBe(true)
    expect(progressionStore.getState().equipCosmetic('tableFelt', 'midnight-sapphire').ok).toBe(true)
    expect(progressionStore.getState().equipCosmetic('profileAura', 'starlight-halo').ok).toBe(true)

    expect(cssProps.get('--gampo-accent-theme')).toBe('#22d3ee')
    expect(cssProps.get('--gampo-felt-theme')).toBe('#0f2752')
    expect(cssProps.get('--gampo-aura-theme')).toBe('#38bdf8')
    expect(dataset.gampoCabinetTheme).toBe('cyber-katana-cyan')
    expect(dataset.gampoFeltTheme).toBe('midnight-sapphire')
    expect(dataset.gampoAuraTheme).toBe('starlight-halo')

    // Persisted cleanly via writeStorage
    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(persisted?.equippedCosmetics).toEqual({
      cabinetGlow: 'cyber-katana-cyan',
      tableFelt: 'midnight-sapphire',
      profileAura: 'starlight-halo',
    })
  })

  it('evaluates Per-Game 5-Star Mastery (Bronze ★1 -> Mythic ★5) and claims Mastery Crates with idempotency', () => {
    expect(GAME_MASTERY_TIERS).toHaveLength(5)
    const now = Date.UTC(2027, 4, 1, 12, 0, 0)
    const ledger: LedgerEntry[] = []

    // 5 rounds on Mines -> Bronze ★1 (3 wins, 2 losses, peak 6x)
    for (let i = 0; i < 5; i += 1) {
      ledger.push({ id: `m-s-${i}`, kind: 'stake', amount: -100, balanceAfter: 900, game: 'mines', createdAt: now + i * 20 })
      if (i < 3) {
        const mult = i === 0 ? 6 : 2
        ledger.push({
          id: `m-r-${i}`,
          kind: 'return',
          amount: 100 * mult,
          balanceAfter: 900 + 100 * mult,
          game: 'mines',
          createdAt: now + i * 20 + 10,
          meta: { multiplier: mult },
        })
      }
    }

    // 250 rounds on Celestial Princess via generic slots templateId -> Mythic ★5!
    for (let i = 0; i < 250; i += 1) {
      ledger.push({
        id: `cp-s-${i}`,
        kind: 'stake',
        amount: -10,
        balanceAfter: 1000,
        game: 'slots',
        createdAt: now + 500 + i * 20,
        meta: { templateId: 'celestial-princess' },
      })
      if (i === 0) {
        ledger.push({
          id: `cp-r-${i}`,
          kind: 'return',
          amount: 1_200,
          balanceAfter: 2200,
          game: 'slots',
          createdAt: now + 500 + i * 20 + 10,
          meta: { templateId: 'celestial-princess', multiplier: 120 },
        })
      }
    }

    // Fast-track test: 10 rounds on Crash with a 12x hit -> Silver ★2 (fastTrackRounds: 10, fastTrackMult: 10)
    for (let i = 0; i < 10; i += 1) {
      ledger.push({ id: `cr-s-${i}`, kind: 'stake', amount: -50, balanceAfter: 950, game: 'crash', createdAt: now + 9000 + i * 20 })
      if (i === 0) {
        ledger.push({
          id: `cr-r-${i}`,
          kind: 'return',
          amount: 600,
          balanceAfter: 1550,
          game: 'crash',
          createdAt: now + 9000 + i * 20 + 10,
          meta: { multiplier: 12 },
        })
      }
    }

    const mastery = computeGameMastery(ledger)
    const cp = mastery.find((m) => m.slug === 'celestial-princess')!
    const crash = mastery.find((m) => m.slug === 'crash')!
    const mines = mastery.find((m) => m.slug === 'mines')!

    expect(cp.starRank).toBe(5)
    expect(cp.rankTier).toBe('mythic')
    expect(cp.rankLabel).toBe('Mythic ★5')
    expect(cp.nextTier).toBeNull()
    expect(cp.personalBestMult).toBe(120)

    expect(crash.starRank).toBe(2)
    expect(crash.rankTier).toBe('silver')
    expect(crash.personalBestMult).toBe(12)

    expect(mines.starRank).toBe(1)
    expect(mines.rankTier).toBe('bronze')
    expect(mines.roundsPlayed).toBe(5)
    expect(mines.wins).toBe(3)
    expect(mines.totalStakedGc).toBe(500)
    expect(mines.totalReturnedGc).toBe(1_000)
    expect(mines.netProfitGc).toBe(500)
    expect(mines.netRoiPct).toBe(100)

    // Wire ledger into walletStore and test Mastery Crate claims
    walletStore.setState({ history: ledger })
    const bal0 = walletStore.getState().balance

    // Silver crate on Mines is locked (only Bronze ★1)
    expect(progressionStore.getState().claimMasteryCrate('mines', 2, now).ok).toBe(false)

    // Bronze crate on Mines succeeds (+500 GC, +100 VIP XP)
    const minesCrate = progressionStore.getState().claimMasteryCrate('mines', 1, now)
    expect(minesCrate.ok).toBe(true)
    expect(minesCrate.amountGc).toBe(500)
    expect(minesCrate.vipXpAdded).toBe(100)
    expect(walletStore.getState().balance).toBe(bal0 + 500)
    expect(progressionStore.getState().claimedMasteryIds).toContain(makeMasteryCrateId('mines', 1))

    // Duplicate claim rejected
    expect(progressionStore.getState().claimMasteryCrate('mines', 1, now + 1).ok).toBe(false)

    // Sweep remaining unlocked crates across Crash (★1, ★2) and Celestial Princess (★1..★5)
    const balBeforeSweep = walletStore.getState().balance
    const sweep = progressionStore.getState().claimAllMasteryCrates(now + 2)
    expect(sweep.ok).toBe(true)
    // Crash (500 + 1,500 = 2,000) + Celestial Princess (500 + 1,500 + 4,000 + 10,000 + 25,000 = 41,000) = 43,000 GC
    expect(sweep.claimedCount).toBe(7)
    expect(sweep.totalGc).toBe(43_000)
    expect(walletStore.getState().balance).toBe(balBeforeSweep + 43_000)

    // Second sweep finds nothing left
    expect(progressionStore.getState().claimAllMasteryCrates(now + 3).ok).toBe(false)

    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect((persisted?.claimedMasteryIds as string[]).length).toBe(8)
  })

  it('evaluates all 8 Solo Boss Chapters, respects Strict Mode, and unlocks GC + Cosmetics on claim', () => {
    expect(SOLO_BOSS_CHAPTERS).toHaveLength(8)
    const now = Date.UTC(2027, 5, 1, 12, 0, 0)

    // Chapter 1: 15x+ on 2 different Anime Slots -> +5,000 GC + celestial-gold
    const ch1 = SOLO_BOSS_CHAPTERS.find((c) => c.id === 'chapter-1-anime-ascendant')!
    const oneAnimeLedger: LedgerEntry[] = [
      { id: 'a1-s', kind: 'stake', amount: -10, balanceAfter: 990, game: 'celestial-princess', createdAt: now },
      { id: 'a1-r', kind: 'return', amount: 200, balanceAfter: 1190, game: 'celestial-princess', createdAt: now + 10, meta: { multiplier: 20 } },
    ]
    const ch1Partial = evaluateBossChapterProgress(ch1, { ledger: oneAnimeLedger })
    expect(ch1Partial.completedStages).toBe(1)
    expect(ch1Partial.ready).toBe(false)

    const twoAnimeLedger: LedgerEntry[] = [
      ...oneAnimeLedger,
      { id: 'a2-s', kind: 'stake', amount: -10, balanceAfter: 1180, game: 'slots', createdAt: now + 20, meta: { templateId: 'moonlight-trinity' } },
      { id: 'a2-r', kind: 'return', amount: 180, balanceAfter: 1360, game: 'slots', createdAt: now + 30, meta: { templateId: 'moonlight-trinity', multiplier: 18 } },
    ]
    const ch1Ready = evaluateBossChapterProgress(ch1, { ledger: twoAnimeLedger })
    expect(ch1Ready.completedStages).toBe(2)
    expect(ch1Ready.ready).toBe(true)

    walletStore.setState({ history: twoAnimeLedger })
    const bal0 = walletStore.getState().balance
    const claimCh1 = progressionStore.getState().claimBossChapter(ch1.id, now + 40)
    expect(claimCh1.ok).toBe(true)
    expect(claimCh1.amountGc).toBe(5_000)
    expect(claimCh1.unlockedCosmetics).toEqual(['celestial-gold'])
    expect(walletStore.getState().balance).toBe(bal0 + 5_000)
    expect(progressionStore.getState().claimedBossChapterIds).toContain(ch1.id)
    expect(progressionStore.getState().unlockedCosmeticIds).toContain('celestial-gold')
    // Can immediately equip unlocked Celestial Gold even at Bronze!
    expect(progressionStore.getState().equipCosmetic('cabinetGlow', 'celestial-gold').ok).toBe(true)
    // Duplicate chapter claim rejected
    expect(progressionStore.getState().claimBossChapter(ch1.id, now + 50).ok).toBe(false)

    // Chapter 5: Strict Mode Legend (50x+ in Strict mode -> +15,000 GC + sovereign-crown)
    const ch5 = SOLO_BOSS_CHAPTERS.find((c) => c.id === 'chapter-5-strict-legend')!
    const luckyHitLedger: LedgerEntry[] = [
      { id: 'lk-s', kind: 'stake', amount: -10, balanceAfter: 990, game: 'limbo', createdAt: now },
      { id: 'lk-r', kind: 'return', amount: 650, balanceAfter: 1640, game: 'limbo', createdAt: now + 10, meta: { multiplier: 65, oddsMode: 'lucky' } },
    ]
    expect(evaluateBossChapterProgress(ch5, { ledger: luckyHitLedger, oddsMode: 'strict' }).ready).toBe(false)

    const strictHitLedger: LedgerEntry[] = [
      { id: 'st-s', kind: 'stake', amount: -10, balanceAfter: 990, game: 'limbo', createdAt: now },
      { id: 'st-r', kind: 'return', amount: 550, balanceAfter: 1540, game: 'limbo', createdAt: now + 10, meta: { multiplier: 55, oddsMode: 'strict' } },
    ]
    oddsModeStore.getState().setMode('strict')
    expect(evaluateBossChapterProgress(ch5, { ledger: strictHitLedger, oddsMode: 'strict' }).ready).toBe(true)

    // Build comprehensive ledger unlocking Chapters 2, 3, 4, 5, 6, 7, 8
    const fullLedger: LedgerEntry[] = [
      ...twoAnimeLedger,
      ...strictHitLedger,
      // 5 precision wins (Mines/Crash/Plinko)
      ...Array.from({ length: 5 }, (_, i): LedgerEntry[] => [
        { id: `p-s-${i}`, kind: 'stake', amount: -10, balanceAfter: 1000, game: i % 2 === 0 ? 'mines' : 'crash', createdAt: now + 100 + i * 20 },
        { id: `p-r-${i}`, kind: 'return', amount: 30, balanceAfter: 1030, game: i % 2 === 0 ? 'mines' : 'crash', createdAt: now + 110 + i * 20, meta: { multiplier: 3 } },
      ]).flat(),
      // 3 profitable trades (Leverage Arena & Pulse Markets)
      ...Array.from({ length: 3 }, (_, i): LedgerEntry[] => [
        { id: `mk-s-${i}`, kind: 'stake', amount: -50, balanceAfter: 1000, game: i === 0 ? 'leverage-arena' : 'pulse-markets', createdAt: now + 300 + i * 20 },
        { id: `mk-r-${i}`, kind: 'return', amount: 120, balanceAfter: 1120, game: i === 0 ? 'leverage-arena' : 'pulse-markets', createdAt: now + 310 + i * 20, meta: { multiplier: 2.4 } },
      ]).flat(),
      // 5 table wins (Blackjack & Poker)
      ...Array.from({ length: 5 }, (_, i): LedgerEntry[] => [
        { id: `tb-s-${i}`, kind: 'stake', amount: -25, balanceAfter: 1000, game: i < 3 ? 'blackjack' : 'poker', createdAt: now + 500 + i * 20 },
        { id: `tb-r-${i}`, kind: 'return', amount: 50, balanceAfter: 1050, game: i < 3 ? 'blackjack' : 'poker', createdAt: now + 510 + i * 20, meta: { multiplier: 2 } },
      ]).flat(),
      // 100x+ show hit for Chapter 6 & Chapter 8
      { id: 'sh-s', kind: 'stake', amount: -10, balanceAfter: 990, game: 'crazy-wheel', createdAt: now + 800 },
      { id: 'sh-r', kind: 'return', amount: 1_200, balanceAfter: 2190, game: 'crazy-wheel', createdAt: now + 810, meta: { multiplier: 120 } },
    ]

    walletStore.setState({
      balance: 20_000,
      totalWagered: 30_000,
      totalWon: 34_500,
      history: fullLedger,
    })
    progressionStore.getState().depositToVault(2_000, now + 900)
    progressionStore.getState().ascendPrestige(now + 910)

    const allEval = evaluateAllBossChapters({
      ledger: fullLedger,
      totalWagered: 30_000,
      vaultBalanceGc: 2_000,
      prestigeRank: 1,
      oddsMode: 'strict',
    })
    expect(allEval.every((c) => c.ready)).toBe(true)

    // Claim Chapter 4 (Macau Ruby) & Chapter 5 (Sovereign Crown) & Chapter 8 (Obsidian Royal + Apex Overdrive)
    const c4 = progressionStore.getState().claimBossChapter('chapter-4-table-shark', now + 920)
    expect(c4.ok).toBe(true)
    expect(c4.amountGc).toBe(8_000)
    expect(c4.unlockedCosmetics).toEqual(['macau-ruby'])

    const c5 = progressionStore.getState().claimBossChapter('chapter-5-strict-legend', now + 930)
    expect(c5.ok).toBe(true)
    expect(c5.amountGc).toBe(15_000)
    expect(c5.unlockedCosmetics).toEqual(['sovereign-crown'])

    const c8 = progressionStore.getState().claimBossChapter('chapter-8-apex-omnibus', now + 940)
    expect(c8.ok).toBe(true)
    expect(c8.amountGc).toBe(25_000)
    expect(c8.unlockedCosmetics).toEqual(['obsidian-royal', 'apex-overdrive'])

    // Verify career analytics selector
    const analytics = computeCareerAnalytics({
      ledger: fullLedger,
      totalWagered: 30_000,
      totalWon: 34_500,
    })
    expect(analytics.trueNetPnlGc).toBe(4_500)
    expect(analytics.lifetimeWageredGc).toBe(30_000)
    expect(analytics.peakMultiplier).toBe(120)
    expect(analytics.longestWinStreak).toBeGreaterThanOrEqual(5)
    expect(analytics.favoriteArena).not.toBeNull()

    const persisted = readStorage<Record<string, unknown> | null>(PROGRESSION_STORAGE_KEY, null)
    expect(persisted?.claimedBossChapterIds).toContain('chapter-5-strict-legend')
    expect(persisted?.unlockedCosmeticIds).toContain('sovereign-crown')
    expect(persisted?.unlockedCosmeticIds).toContain('apex-overdrive')
  })
})
