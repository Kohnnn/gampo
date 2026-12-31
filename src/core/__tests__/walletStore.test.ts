import { beforeEach, describe, expect, it } from 'vitest'
import { STARTING_BALANCE, walletStore } from '../walletStore'

describe('core/walletStore', () => {
  beforeEach(() => {
    walletStore.getState().resetBalance()
  })

  it('initializes with STARTING_BALANCE and clean counters', () => {
    const state = walletStore.getState()
    expect(state.balance).toBe(STARTING_BALANCE)
    expect(state.totalWagered).toBe(0)
    expect(state.totalWon).toBe(0)
    expect(state.xp).toBe(0)
    expect(state.history).toEqual([])
  })

  it('deducts stake on placeStake and records a stake ledger entry', () => {
    const ok = walletStore.getState().placeStake(50, 'hilo')
    const state = walletStore.getState()

    expect(ok).toBe(true)
    expect(state.balance).toBe(STARTING_BALANCE - 50)
    expect(state.totalWagered).toBe(50)
    expect(state.xp).toBe(5)
    expect(state.history).toHaveLength(1)
    expect(state.history[0]).toMatchObject({
      kind: 'stake',
      amount: -50,
      game: 'hilo',
      balanceAfter: STARTING_BALANCE - 50,
    })
  })

  it('rejects stakes exceeding balance or non-positive/invalid amounts', () => {
    expect(walletStore.getState().placeStake(STARTING_BALANCE + 1, 'tarot')).toBe(false)
    expect(walletStore.getState().placeStake(0, 'tarot')).toBe(false)
    expect(walletStore.getState().placeStake(-25, 'tarot')).toBe(false)
    expect(walletStore.getState().placeStake(Number.NaN, 'tarot')).toBe(false)
    expect(walletStore.getState().placeStake(Number.POSITIVE_INFINITY, 'tarot')).toBe(false)

    const state = walletStore.getState()
    expect(state.balance).toBe(STARTING_BALANCE)
    expect(state.totalWagered).toBe(0)
    expect(state.history).toHaveLength(0)
  })

  it('credits returns, updates totalWon, and logs history with metadata', () => {
    walletStore.getState().placeStake(100, 'rps')
    const credited = walletStore.getState().creditReturn(215, 'rps', { streak: 2 })
    const state = walletStore.getState()

    expect(credited).toBe(true)
    expect(state.balance).toBe(STARTING_BALANCE - 100 + 215)
    expect(state.totalWon).toBe(215)
    expect(state.history).toHaveLength(2)
    expect(state.history[1]).toMatchObject({
      kind: 'return',
      amount: 215,
      game: 'rps',
      balanceAfter: STARTING_BALANCE + 115,
      meta: { streak: 2 },
    })
  })

  it('rejects negative or non-finite returns on creditReturn', () => {
    expect(walletStore.getState().creditReturn(-10, 'guess')).toBe(false)
    expect(walletStore.getState().creditReturn(Number.NaN, 'guess')).toBe(false)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE)
    expect(walletStore.getState().history).toHaveLength(0)
  })

  it('supports claiming practice credits and toggling favorites', () => {
    expect(walletStore.getState().claimPracticeCredits(250)).toBe(true)
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE + 250)

    walletStore.getState().toggleFavorite('hilo')
    expect(walletStore.getState().favorites).toContain('hilo')

    walletStore.getState().toggleFavorite('hilo')
    expect(walletStore.getState().favorites).not.toContain('hilo')
  })
})
