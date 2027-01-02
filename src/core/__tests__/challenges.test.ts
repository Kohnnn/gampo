import { beforeEach, describe, expect, it } from 'vitest'
import {
  LIVE_CHALLENGES,
  TOTAL_CHALLENGE_POOL_GC,
  evaluateChallengeProgress,
  getChallengeById,
  matchNewlyUnlockedChallenge,
  normalizeChallengeSlug,
} from '../challenges'
import { STARTING_BALANCE, walletStore } from '../walletStore'
import type { GameSlug, LedgerEntry } from '../types'

function makeLedger(
  entries: Array<{
    kind: LedgerEntry['kind']
    amount: number
    game?: GameSlug
    meta?: Record<string, unknown>
  }>,
): LedgerEntry[] {
  let balance = 1000
  return entries.map((item, idx) => {
    balance += item.amount
    return {
      id: `test-ledger-${idx}`,
      kind: item.kind,
      amount: item.amount,
      game: item.game,
      balanceAfter: balance,
      createdAt: 1_700_000_000_000 + idx * 1000,
      meta: item.meta,
    }
  })
}

describe('core/challenges — Live Multiplier Challenges', () => {
  it('defines 12 unique flagship challenges totaling 163,000 virtual practice GC', () => {
    expect(LIVE_CHALLENGES).toHaveLength(12)
    expect(TOTAL_CHALLENGE_POOL_GC).toBe(163_000)

    const ids = new Set(LIVE_CHALLENGES.map((c) => c.id))
    expect(ids.size).toBe(12)

    for (const challenge of LIVE_CHALLENGES) {
      expect(challenge.targetMultiplier).toBeGreaterThan(0)
      expect(challenge.rewardGc).toBeGreaterThan(0)
      expect(challenge.gameSlugs.length).toBeGreaterThan(0)
      expect(challenge.route.startsWith('/')).toBe(true)
      expect(challenge.cover.startsWith('/assets/games/covers/')).toBe(true)
    }

    expect(getChallengeById('starlight-ascent')).toMatchObject({
      targetMultiplier: 25,
      rewardGc: 15_000,
      primarySlug: 'celestial-princess',
    })
    expect(getChallengeById('outlaw-showdown')).toMatchObject({
      targetMultiplier: 30,
      rewardGc: 20_000,
      primarySlug: 'wanted-revelation',
    })
    expect(getChallengeById('high-roller-table')?.gameSlugs).toEqual(['blackjack', 'poker'])
  })

  it('normalizes known aliases cleanly', () => {
    expect(normalizeChallengeSlug('21')).toBe('blackjack')
    expect(normalizeChallengeSlug('STARLIGHT-PRINCESS')).toBe('celestial-princess')
    expect(normalizeChallengeSlug('perp-arena')).toBe('leverage-arena')
    expect(normalizeChallengeSlug('  mines  ')).toBe('mines')
    expect(normalizeChallengeSlug('')).toBe('')
  })

  it('returns locked zero-progress entries on empty history', () => {
    const progress = evaluateChallengeProgress([], [])
    expect(progress).toHaveLength(12)
    for (const row of progress) {
      expect(row.bestMultiplier).toBe(0)
      expect(row.unlocked).toBe(false)
      expect(row.claimed).toBe(false)
      expect(row.progressPct).toBe(0)
    }
  })

  it('evaluates partial, unlocked, capped, and claimed progress from ledger history', () => {
    const history = makeLedger([
      // Partial hit on Celestial Princess 1000 (12.5x / 25x = 50%)
      { kind: 'stake', amount: -20, game: 'celestial-princess' },
      { kind: 'return', amount: 250, game: 'celestial-princess', meta: { multiplier: 12.5 } },
      // Unlocked via return/stake ratio (no meta.multiplier) on Crash (14x >= 10x)
      { kind: 'stake', amount: -50, game: 'crash' },
      { kind: 'return', amount: 700, game: 'crash' },
      // Multi-game challenge unlocked on Poker (3x >= 2.5x)
      { kind: 'stake', amount: -100, game: 'poker' },
      { kind: 'return', amount: 300, game: 'poker' },
      // Standalone slot played inside /slots studio via meta.templateId (35x >= 30x)
      { kind: 'stake', amount: -10, game: 'slots' },
      {
        kind: 'return',
        amount: 350,
        game: 'slots',
        meta: { templateId: 'wanted-revelation', multiplier: 35 },
      },
      // Rollback return must be ignored
      { kind: 'stake', amount: -10, game: 'plinko' },
      { kind: 'return', amount: 500, game: 'plinko', meta: { rollback: true, multiplier: 50 } },
    ])

    const progress = evaluateChallengeProgress(history, ['rocket-rider'])
    const byId = Object.fromEntries(progress.map((p) => [p.id, p]))

    expect(byId['starlight-ascent']).toMatchObject({
      bestMultiplier: 12.5,
      unlocked: false,
      claimed: false,
      progressPct: 50,
    })
    expect(byId['rocket-rider']).toMatchObject({
      bestMultiplier: 14,
      unlocked: true,
      claimed: true,
      progressPct: 100,
    })
    expect(byId['high-roller-table']).toMatchObject({
      bestMultiplier: 3,
      unlocked: true,
      claimed: false,
      progressPct: 100,
    })
    expect(byId['outlaw-showdown']).toMatchObject({
      bestMultiplier: 35,
      unlocked: true,
      claimed: false,
      progressPct: 100,
    })
    expect(byId['gravity-master']).toMatchObject({
      bestMultiplier: 0,
      unlocked: false,
      claimed: false,
      progressPct: 0,
    })
  })

  it('merges optional bestMultiplierByGame when ledger history rolled over', () => {
    const progress = evaluateChallengeProgress([], [], {
      'mega-ball': 22.5,
      'blue-samurai': 12.5,
    })
    const byId = Object.fromEntries(progress.map((p) => [p.id, p]))

    expect(byId['mega-ball-fever']).toMatchObject({
      bestMultiplier: 22.5,
      unlocked: true,
      progressPct: 100,
    })
    expect(byId['shogun-split']).toMatchObject({
      bestMultiplier: 12.5,
      unlocked: false,
      progressPct: 50,
    })
  })

  it('matches newly unlocked unclaimed challenges and ignores claimed or sub-target hits', () => {
    expect(matchNewlyUnlockedChallenge('celestial-princess', 24.99, [])).toBeNull()
    expect(matchNewlyUnlockedChallenge('celestial-princess', 25, [])?.id).toBe('starlight-ascent')
    expect(matchNewlyUnlockedChallenge('celestial-princess', 54.94, ['starlight-ascent'])).toBeNull()

    expect(matchNewlyUnlockedChallenge('poker', 2.5, [])?.id).toBe('high-roller-table')
    expect(matchNewlyUnlockedChallenge('blackjack', 3.0, [])?.id).toBe('high-roller-table')
    expect(matchNewlyUnlockedChallenge('21', 2.6, [])?.id).toBe('high-roller-table')
    expect(
      matchNewlyUnlockedChallenge('slots', 25, [], { templateId: 'blue-samurai' })?.id,
    ).toBe('shogun-split')

    expect(matchNewlyUnlockedChallenge('leverage-arena', 4, [])?.id).toBe('leverage-whale')
    expect(matchNewlyUnlockedChallenge('pulse-markets', 5.2, [])?.id).toBe('pulse-oracle')
    expect(matchNewlyUnlockedChallenge('stock-market-live', 3.1, [])?.id).toBe('wall-street-bull')
    expect(matchNewlyUnlockedChallenge('mines', 6.5, [])?.id).toBe('diamond-sweeper')
    expect(matchNewlyUnlockedChallenge('plinko', 26, [])?.id).toBe('gravity-master')
    expect(matchNewlyUnlockedChallenge('unknown-game', 500, [])).toBeNull()
    expect(matchNewlyUnlockedChallenge('crash', Number.NaN, [])).toBeNull()
  })
})

describe('walletStore integration — Challenge Toasts, Bounty Claims & Flex Vault', () => {
  beforeEach(() => {
    walletStore.getState().resetBalance()
    walletStore.setState({
      claimedChallengeIds: [],
      flexVaultHits: [],
      bestMultiplierByGame: {},
    })
  })

  it('pushes a deduped unlock toast in creditReturn and allows claiming bounty once', () => {
    walletStore.getState().placeStake(10, 'celestial-princess')
    walletStore.getState().creditReturn(549.4, 'celestial-princess', { multiplier: 54.94 })

    const firstToasts = walletStore.getState().toasts
    expect(firstToasts).toHaveLength(1)
    expect(firstToasts[0].message).toContain('🏆 Challenge Unlocked: Starlight Ascent')
    expect(firstToasts[0].message).toContain('Claim +15,000 GC in Missions!')

    // Second qualifying hit in same session should NOT push a duplicate unlock toast
    walletStore.getState().placeStake(10, 'celestial-princess')
    walletStore.getState().creditReturn(300, 'celestial-princess', { multiplier: 30 })
    expect(walletStore.getState().toasts).toHaveLength(1)

    const balanceBeforeClaim = walletStore.getState().balance
    const claimed = walletStore
      .getState()
      .claimChallengeBounty('starlight-ascent', 15_000, 'Starlight Ascent')
    expect(claimed).toBe(true)
    expect(walletStore.getState().balance).toBe(balanceBeforeClaim + 15_000)
    expect(walletStore.getState().claimedChallengeIds).toContain('starlight-ascent')

    // Re-claiming must fail cleanly
    expect(
      walletStore.getState().claimChallengeBounty('starlight-ascent', 15_000, 'Starlight Ascent'),
    ).toBe(false)
    expect(walletStore.getState().balance).toBe(balanceBeforeClaim + 15_000)
  })

  it('saves hits to Flex Vault, caps at top 50 by multiplier, and supports removal', () => {
    const saved = walletStore.getState().saveHitToFlexVault({
      id: 'hit-starlight-1',
      game: 'celestial-princess',
      gameTitle: 'Celestial Princess 1000',
      multiplier: 54.94,
      payoutGc: 549.4,
      stakeGc: 10,
      hitContext: 'STARLIGHT CASCADE · 12× HEART',
    })
    expect(saved).not.toBeNull()
    expect(walletStore.getState().flexVaultHits).toHaveLength(1)

    // Save 55 more hits with multipliers 2..56 -> should cap at 50 and retain top multipliers
    for (let i = 1; i <= 55; i += 1) {
      walletStore.getState().saveHitToFlexVault({
        game: 'crash',
        gameTitle: 'Crash',
        multiplier: 1 + i,
        payoutGc: 10 * (1 + i),
        stakeGc: 10,
      })
    }

    const vault = walletStore.getState().flexVaultHits
    expect(vault).toHaveLength(50)
    expect(vault[0].multiplier).toBe(56)
    expect(vault.some((item) => item.id === 'hit-starlight-1')).toBe(true)

    walletStore.getState().removeFlexVaultHit('hit-starlight-1')
    expect(walletStore.getState().flexVaultHits).toHaveLength(49)
    expect(
      walletStore.getState().flexVaultHits.some((item) => item.id === 'hit-starlight-1'),
    ).toBe(false)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE)
  })
})
