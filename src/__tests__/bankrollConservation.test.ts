import { beforeEach, describe, expect, it } from 'vitest'
import { round2 } from '../core/format'
import { createSeededStream } from '../core/rng'
import { GAME_SLUGS } from '../core/types'
import { STARTING_BALANCE, walletStore } from '../core/walletStore'

describe('Bankroll Conservation & Wallet Integrity', () => {
  beforeEach(() => {
    walletStore.getState().resetBalance()
  })

  it('rejects zero, negative, sub-cent dust, NaN, Infinity, and over-balance stakes without mutating state', () => {
    const invalidStakes = [
      0,
      -0,
      -1,
      -0.01,
      0.001,
      0.004,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      STARTING_BALANCE + 0.01,
      STARTING_BALANCE * 10,
      Number.MAX_VALUE,
    ]

    for (const badStake of invalidStakes) {
      expect(walletStore.getState().placeStake(badStake, 'dice')).toBe(false)
    }

    const state = walletStore.getState()
    expect(state.balance).toBe(STARTING_BALANCE)
    expect(state.totalWagered).toBe(0)
    expect(state.totalWon).toBe(0)
    expect(state.history).toHaveLength(0)
  })

  it('allows exact max-bet (balance === stake) down to 0.00 and rejects subsequent stakes', () => {
    expect(walletStore.getState().placeStake(STARTING_BALANCE, 'roulette')).toBe(true)
    expect(walletStore.getState().balance).toBe(0)
    expect(walletStore.getState().totalWagered).toBe(STARTING_BALANCE)
    expect(walletStore.getState().placeStake(0.01, 'roulette')).toBe(false)
    expect(walletStore.getState().placeStake(1, 'roulette')).toBe(false)
    expect(walletStore.getState().balance).toBe(0)
  })

  it('prevents IEEE-754 floating-point cent drift (0.30 - 0.10 - 0.20 === 0.00 exact)', () => {
    // Burn balance down to 0.30 exact
    expect(walletStore.getState().placeStake(STARTING_BALANCE - 0.3, 'dice')).toBe(true)
    expect(walletStore.getState().balance).toBe(0.3)

    expect(walletStore.getState().placeStake(0.1, 'dice')).toBe(true)
    expect(walletStore.getState().balance).toBe(0.2)

    // Without cent rounding, 0.3 - 0.1 === 0.19999999999999998 < 0.20 would falsely reject this!
    expect(walletStore.getState().placeStake(0.2, 'dice')).toBe(true)
    expect(walletStore.getState().balance).toBe(0)
  })

  it('rejects negative, NaN, Infinity, and overflow returns on creditReturn and claimPracticeCredits', () => {
    const badReturns = [-0.01, -50, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_VALUE]
    for (const amount of badReturns) {
      expect(walletStore.getState().creditReturn(amount, 'crash')).toBe(false)
    }

    const badClaims = [0, -10, 0.001, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE]
    for (const amount of badClaims) {
      expect(walletStore.getState().claimPracticeCredits(amount)).toBe(false)
    }

    const state = walletStore.getState()
    expect(state.balance).toBe(STARTING_BALANCE)
    expect(Number.isFinite(state.balance)).toBe(true)
    expect(state.totalWon).toBe(0)
    expect(state.history).toHaveLength(0)

    // Zero return is permitted (loss settlement ledger entry) and preserves balance
    expect(walletStore.getState().creditReturn(0, 'slots')).toBe(true)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE)
  })

  it('conserves bankroll identity exactly across 1,000 fixed-seed rounds covering all 36 games', () => {
    const stream = createSeededStream(
      'bankroll-conservation-server-seed-0001',
      'bankroll-conservation-client-seed-0001',
    )
    let expectedPracticeCredits = 0

    for (let round = 0; round < 1_000; round += 1) {
      const slug = GAME_SLUGS[round % GAME_SLUGS.length]
      let currentBalance = walletStore.getState().balance
      if (currentBalance < 10) {
        expect(walletStore.getState().claimPracticeCredits(250)).toBe(true)
        expectedPracticeCredits = round2(expectedPracticeCredits + 250)
        currentBalance = walletStore.getState().balance
      }

      const maxWager = Math.min(currentBalance, 50)
      const stake = round2(Math.max(0.5, stream.nextRange(`stake:${round}`, 0.5, maxWager)))
      const placed = walletStore.getState().placeStake(stake, slug)
      expect(placed).toBe(true)

      const mult = stream.nextFloat(`win:${round}`) < 0.45
        ? round2(stream.nextRange(`mult:${round}`, 0.5, 4.2))
        : 0
      const payout = round2(stake * mult)
      expect(walletStore.getState().creditReturn(payout, slug, { round, mult })).toBe(true)

      const snapshot = walletStore.getState()
      expect(Number.isFinite(snapshot.balance)).toBe(true)
      expect(Number.isNaN(snapshot.balance)).toBe(false)
      expect(snapshot.balance).toBeGreaterThanOrEqual(0)
    }

    const finalState = walletStore.getState()
    const conserved = round2(
      STARTING_BALANCE + expectedPracticeCredits - finalState.totalWagered + finalState.totalWon,
    )
    expect(finalState.balance).toBe(conserved)

    // Ledger is bounded to MAX_HISTORY_ENTRIES (500) to avoid storage bloat,
    // and every retained transition must conserve exact cent-accurate balances.
    expect(finalState.history.length).toBeGreaterThan(0)
    expect(finalState.history.length).toBeLessThanOrEqual(500)
    let running = round2(finalState.history[0].balanceAfter - finalState.history[0].amount)
    for (const entry of finalState.history) {
      running = round2(running + entry.amount)
      expect(entry.balanceAfter).toBe(running)
      expect(entry.balanceAfter).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(entry.balanceAfter)).toBe(true)
    }
    expect(running).toBe(finalState.balance)
  })

  it('matches STARTING_BALANCE entry-for-entry across an uncapped 200-round ledger', () => {
    const stream = createSeededStream('uncapped-ledger-seed', 'uncapped-client')
    for (let round = 0; round < 200; round += 1) {
      const slug = GAME_SLUGS[round % GAME_SLUGS.length]
      const stake = round2(stream.nextRange(`u-stake:${round}`, 1, 5))
      expect(walletStore.getState().placeStake(stake, slug)).toBe(true)
      const payout = round2(stake * (stream.nextFloat(`u-win:${round}`) < 0.45 ? 1.8 : 0))
      expect(walletStore.getState().creditReturn(payout, slug, { round })).toBe(true)
    }
    const finalState = walletStore.getState()
    expect(finalState.history).toHaveLength(400)
    let running = STARTING_BALANCE
    for (const entry of finalState.history) {
      running = round2(running + entry.amount)
      expect(entry.balanceAfter).toBe(running)
    }
    expect(running).toBe(finalState.balance)
  })
})
