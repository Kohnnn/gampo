import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('howler', () => {
  const volumeSpy = vi.fn()
  const muteSpy = vi.fn()
  class MockHowl {
    play = vi.fn(() => 1)
    stop = vi.fn()
    volume = vi.fn()
    state = vi.fn(() => 'loaded')
    constructor(_opts: unknown) {}
  }
  return {
    Howl: MockHowl,
    Howler: { volume: volumeSpy, mute: muteSpy },
  }
})

import { formatCredits, formatMultiplier, formatPct, round2 } from '../core/format'
import { AUDIO_MANIFEST, audioEngine, playSound, stopSound, type AudioEvent } from '../core/audio'
import {
  DEFAULT_PINNED_GAMES,
  STARTING_BALANCE,
  walletStore,
} from '../core/walletStore'
import {
  CHICKEN_SETTINGS,
  PLINKO_LADDERS,
  POKER_SEATS,
  ROULETTE_RED_NUMBERS,
  SIC_BO_ALL_BETS,
  TOWER_MODES,
  baccaratPayoutMultiplier,
  buildWheelMultipliers,
  caseRarityName,
  caseRarityTier,
  chickenMultiplier,
  coinFlipStreakMultiplier,
  combinations,
  computeCaseTable,
  crashPointFromRoll,
  diceMultiplier,
  diceWinChance,
  dinoCrashPointFromRoll,
  drillCollapseDepthFromRoll,
  drillMultiplier,
  evaluateDice,
  evaluateHiloGuess,
  evaluateLimbo,
  evaluateRps,
  evaluateSicBoBet,
  evaluateSlide,
  flipTargetMultiplier,
  guessMultiplier,
  hiloOddsForRank,
  hiloStepMultiplier,
  kenoPayoutMultiplier,
  limboOutcomeFromRoll,
  lotteryMultiplier,
  minesMultiplier,
  molesMultiplier,
  pokerShowdownPayout,
  pumpBurstStepFromRoll,
  pumpMultiplier,
  rouletteBetMultiplier,
  selectWeightedCaseEntry,
  settleCasinoWarBattle,
  settleCasinoWarShowdown,
  slideOutcomeFromRoll,
  tarotPayoutMultiplier,
} from '../core/gameMath'
import { createSeededStream } from '../core/rng'
import {
  createSlotGrid,
  evaluateSlot,
  spinSlot,
  weightedSlotSymbol,
  type SlotGrid,
} from '../engines/slot/slotMath'
import {
  SLOT_TEMPLATES,
  getSlotTemplate,
  symbolById,
} from '../engines/slot/slotTemplates'

describe('core/format edge cases', () => {
  it('normalizes -0, NaN, Infinity, and rounds half-cent IEEE-754 boundaries cleanly', () => {
    expect(Object.is(round2(-0), 0)).toBe(true)
    expect(Object.is(round2(-0.001), 0)).toBe(true)
    expect(round2(Number.NaN)).toBe(0)
    expect(round2(Number.POSITIVE_INFINITY)).toBe(0)
    expect(round2(Number.NEGATIVE_INFINITY)).toBe(0)
    expect(round2(1.005)).toBe(1.01)
    expect(round2(12.345)).toBe(12.35)
    expect(round2(-42.556)).toBe(-42.56)

    expect(formatCredits(1234.5)).toBe('1,234.5 GC')
    expect(formatCredits(Number.NaN)).toBe('0 GC')
    expect(formatCredits(-0.001)).toBe('0 GC')

    expect(formatMultiplier(2.5)).toBe('2.50x')
    expect(formatMultiplier(Number.POSITIVE_INFINITY)).toBe('0.00x')

    expect(formatPct(96.556)).toBe('96.56%')
    expect(formatPct(Number.NaN)).toBe('0.00%')
  })
})

describe('core/audio engine resilience & manifest completeness', () => {
  beforeEach(() => {
    walletStore.getState().resetBalance()
    walletStore.getState().setAudioPrefs({ soundMuted: false, volume: 0.65 })
  })

  it('defines all 12 AudioEvents, respects mute state, clamps volume, and stops cleanly', () => {
    const events: AudioEvent[] = [
      'click', 'chip', 'deal', 'flip', 'spin', 'tick',
      'win', 'bigwin', 'lose', 'explode', 'cashout', 'drop',
    ]
    for (const event of events) {
      expect(AUDIO_MANIFEST[event]).toMatch(/^\/audio\//)
    }

    // Playing while unmuted succeeds and returns a sound handle id
    expect(playSound('click')).toBe(1)
    expect(playSound('win')).toBe(1)

    // Muting blocks playback cleanly
    walletStore.getState().setAudioPrefs({ soundMuted: true })
    expect(playSound('click')).toBeNull()
    expect(audioEngine.play('bigwin')).toBeNull()

    // Volume clamping never throws on out-of-range or NaN inputs
    expect(() => audioEngine.setVolume(-5)).not.toThrow()
    expect(() => audioEngine.setVolume(2.5)).not.toThrow()
    expect(() => audioEngine.setVolume(Number.NaN)).not.toThrow()
    expect(() => audioEngine.setMuted(false)).not.toThrow()
    expect(() => stopSound('click')).not.toThrow()
    expect(() => stopSound()).not.toThrow()
  })
})

describe('core/walletStore v2.3.0 progression, pins, milestones, toasts, and inventory', () => {
  beforeEach(() => {
    walletStore.getState().resetBalance()
    walletStore.setState({
      pinnedGames: [...DEFAULT_PINNED_GAMES],
      claimedMilestones: [],
      favorites: [],
      sessionStatsStartedAt: 0,
      soundMuted: false,
      bgmMuted: false,
      volume: 0.65,
      reducedMotion: false,
    })
  })

  it('toggles pinned games cleanly and enforces the 16-item pin cap', () => {
    walletStore.getState().togglePinnedGame('crash')
    expect(walletStore.getState().pinnedGames).not.toContain('crash')
    walletStore.getState().togglePinnedGame('crash')
    expect(walletStore.getState().pinnedGames[0]).toBe('crash')

    const slugs = [
      'dice', 'limbo', 'wheel', 'slide', 'roulette', 'baccarat', 'poker', 'keno',
      'tower', 'diamonds', 'snakes', 'moles', 'lottery', 'cases', 'packs', 'darts', 'guess',
    ] as const
    for (const slug of slugs) {
      walletStore.getState().togglePinnedGame(slug)
    }
    expect(walletStore.getState().pinnedGames).toHaveLength(16)
  })

  it('claims milestones idempotently, rejects invalid rewards, and caps toasts at 6', () => {
    expect(walletStore.getState().claimMilestone('', 50)).toBe(false)
    expect(walletStore.getState().claimMilestone('m1', 0)).toBe(false)
    expect(walletStore.getState().claimMilestone('m1', -10)).toBe(false)
    expect(walletStore.getState().claimMilestone('m1', 0.001)).toBe(false)
    expect(walletStore.getState().claimMilestone('m1', Number.NaN)).toBe(false)
    expect(walletStore.getState().claimMilestone('m1', Number.MAX_VALUE)).toBe(false)

    expect(walletStore.getState().claimMilestone('first-bet', 125.5, 'First Spin')).toBe(true)
    expect(walletStore.getState().balance).toBe(round2(STARTING_BALANCE + 125.5))
    expect(walletStore.getState().claimedMilestones).toContain('first-bet')
    expect(walletStore.getState().history.at(-1)?.meta).toEqual({ milestoneId: 'first-bet' })
    expect(walletStore.getState().toasts.at(-1)?.title).toBe('Milestone: First Spin')

    // Duplicate milestone claim is rejected idempotently
    expect(walletStore.getState().claimMilestone('first-bet', 125.5, 'First Spin')).toBe(false)
    expect(walletStore.getState().balance).toBe(round2(STARTING_BALANCE + 125.5))

    // Toast queue caps at 6 and dismisses by id
    for (let i = 0; i < 10; i += 1) {
      walletStore.getState().pushToast({
        id: `t-${i}`,
        title: `Toast ${i}`,
        message: `Message ${i}`,
        tone: 'info',
        createdAt: i,
      })
    }
    expect(walletStore.getState().toasts).toHaveLength(6)
    expect(walletStore.getState().toasts[0].id).toBe('t-4')
    walletStore.getState().dismissToast('t-4')
    expect(walletStore.getState().toasts).toHaveLength(5)
  })

  it('derives level and all 6 VIP rank tiers monotonically across XP thresholds', () => {
    const checkRank = (targetXp: number, expectedRank: string) => {
      walletStore.setState({ balance: 1_000_000, xp: targetXp - 10, level: 1, vipRank: 'bronze' })
      expect(walletStore.getState().placeStake(100, 'dice')).toBe(true)
      expect(walletStore.getState().vipRank).toBe(expectedRank)
      expect(walletStore.getState().level).toBe(1 + Math.floor(targetXp / 250))
    }

    checkRank(10, 'bronze')
    checkRank(250, 'silver')
    checkRank(1000, 'gold')
    checkRank(3000, 'platinum')
    checkRank(7500, 'diamond')
    checkRank(15000, 'obsidian')
  })

  it('updates session stats, clamps audio prefs, and supports all 3 caseInventory update forms', () => {
    walletStore.getState().resetSessionStats()
    expect(walletStore.getState().sessionStatsStartedAt).toBeGreaterThan(0)

    walletStore.getState().setAudioPrefs({ soundMuted: true, bgmMuted: true, volume: 1.8, reducedMotion: true })
    expect(walletStore.getState()).toMatchObject({
      soundMuted: true,
      bgmMuted: true,
      volume: 1,
      reducedMotion: true,
    })
    walletStore.getState().setAudioPrefs({ volume: -0.5 })
    expect(walletStore.getState().volume).toBe(0)
    walletStore.getState().setAudioPrefs({ volume: Number.NaN })
    expect(walletStore.getState().volume).toBe(0)

    const drop1 = { id: 'd1', caseId: 'c1', rarity: 'Rare', label: 'A', value: 5, opened: true, createdAt: 1 }
    const drop2 = { id: 'd2', caseId: 'c1', rarity: 'Epic', label: 'B', value: 12, opened: true, createdAt: 2 }
    const drop3 = { id: 'd3', caseId: 'c1', rarity: 'Covert', label: 'C', value: 50, opened: true, createdAt: 3 }

    walletStore.getState().addCaseDrop(drop1)
    expect(walletStore.getState().caseInventory).toEqual([drop1])

    walletStore.getState().updateCaseInventory(drop2)
    expect(walletStore.getState().caseInventory).toEqual([drop1, drop2])

    walletStore.getState().updateCaseInventory((items) => items.filter((d) => d.id !== 'd1'))
    expect(walletStore.getState().caseInventory).toEqual([drop2])

    walletStore.getState().updateCaseInventory([drop3])
    expect(walletStore.getState().caseInventory).toEqual([drop3])
  })
})

describe('engines/slot edge cases across all 5 mechanic families', () => {
  it('handles weightedSlotSymbol edge rolls, unknown template fallback, and symbolById lookup', () => {
    const vault = getSlotTemplate('unknown-nonexistent-slot')
    expect(vault.id).toBe('vault-rush')
    expect(symbolById('vault-rush', vault.symbols[0].id)).toEqual(vault.symbols[0])
    expect(symbolById('vault-rush', 'missing-symbol')).toBeUndefined()

    expect(weightedSlotSymbol(vault, Number.NaN)).toEqual(vault.symbols[0])
    expect(weightedSlotSymbol(vault, -1)).toEqual(vault.symbols[0])
    expect(weightedSlotSymbol(vault, 0)).toEqual(vault.symbols[0])
    expect(weightedSlotSymbol(vault, 0.999999999)).toEqual(vault.symbols[vault.symbols.length - 1])
    expect(weightedSlotSymbol(vault, 5)).toEqual(vault.symbols[vault.symbols.length - 1])
  })

  it('evaluates collector mechanic with wild vs 3+ bonus vs <3 bonus and enforces zero-stake guard', () => {
    const vault = SLOT_TEMPLATES['vault-rush']
    const bonus = vault.symbols.find((s) => s.kind === 'bonus')!
    const wild = vault.symbols.find((s) => s.kind === 'wild')!
    const [a, k, q, j, ten] = vault.symbols

    // 2 bonus cells WITHOUT wild -> no collection triggered
    const noCollectGrid: SlotGrid = [
      [bonus.id, k.id, q.id],
      [j.id, ten.id, a.id],
      [bonus.id, q.id, j.id],
      [ten.id, a.id, k.id],
      [q.id, j.id, ten.id],
    ]
    const noCollect = evaluateSlot('vault-rush', noCollectGrid, 10)
    expect(noCollect.collectedValues).toHaveLength(2)
    expect(noCollect.collectorTotal).toBe(0)
    expect(noCollect.bonusTriggered).toBe(false)

    // 2 bonus cells WITH wild -> collectorTotal > 0 and cells highlighted
    const withWildGrid = noCollectGrid.map((c) => [...c])
    withWildGrid[4][0] = wild.id
    const withWild = evaluateSlot('vault-rush', withWildGrid, 10, undefined, {
      stream: createSeededStream('collector-seed', 'collector-client'),
    })
    expect(withWild.collectorTotal).toBeGreaterThan(0)
    expect(withWild.totalPayout).toBeGreaterThanOrEqual(withWild.collectorTotal)

    // 3 bonus cells WITHOUT wild -> triggers collector AND bonusTriggered
    const threeBonusGrid = noCollectGrid.map((c) => [...c])
    threeBonusGrid[4][2] = bonus.id
    const threeBonus = evaluateSlot('vault-rush', threeBonusGrid, 10, undefined, {
      stream: createSeededStream('collector-seed', 'collector-client'),
    })
    expect(threeBonus.bonusTriggered).toBe(true)
    expect(threeBonus.collectorTotal).toBeGreaterThan(0)

    // Zero stake must zero collectorTotal & totalPayout
    const zeroStake = evaluateSlot('vault-rush', threeBonusGrid, 0)
    expect(zeroStake.collectorTotal).toBe(0)
    expect(zeroStake.totalPayout).toBe(0)
  })

  it('evaluates mansion-megaways mystery transform, scatter anticipation reels, and persistent multipliers', () => {
    const mansion = SLOT_TEMPLATES['mansion-megaways']
    const bonus = mansion.symbols.find((s) => s.kind === 'bonus')!
    const scatter = mansion.symbols.find((s) => s.kind === 'scatter')!
    const hero = mansion.symbols.find((s) => s.id.endsWith('-hero'))!
    const ten = mansion.symbols.find((s) => s.label === '10')!

    const heights = [3, 3, 3, 3, 3, 3]
    // Put bonus symbols on cols 0..3 row 0 (transforms to hero -> 4-reel megaways win!)
    // Put 2 scatters on cols 0..1 row 1 (triggers anticipation on reels 2, 3, 4, 5!)
    const grid: SlotGrid = Array.from({ length: 6 }, (_, col) =>
      Array.from({ length: 6 }, (_, row) => {
        if (row === 0 && col < 4) return bonus.id
        if (row === 1 && col < 2) return scatter.id
        return ten.id
      }),
    )

    const baseEval = evaluateSlot('mansion-megaways', grid, 10, undefined, {
      reelHeights: heights,
      allowCascades: false,
      persistentMultiplier: 1,
    })
    expect(baseEval.wins.some((w) => w.symbolId === hero.id && w.count >= 4)).toBe(true)
    expect(baseEval.anticipationReels).toEqual([2, 3, 4, 5])

    const boostedEval = evaluateSlot('mansion-megaways', grid, 10, undefined, {
      reelHeights: heights,
      allowCascades: false,
      persistentMultiplier: 4,
    })
    expect(boostedEval.totalPayout).toBeCloseTo(baseEval.totalPayout * 4, 6)

    // Seeded createSlotGrid with options + stream is 100% reproducible
    const g1 = createSlotGrid('wanted-revelation', {
      stickyWildReels: [1, 3],
      guaranteedScatters: 3,
      stream: createSeededStream('sticky-s', 'sticky-c'),
    })
    const g2 = createSlotGrid('wanted-revelation', {
      stickyWildReels: [1, 3],
      guaranteedScatters: 3,
      stream: createSeededStream('sticky-s', 'sticky-c'),
    })
    expect(g1.symbols).toEqual(g2.symbols)
    expect(g1.fairness.digest).toBe(g2.fairness.digest)

    // spinSlot accepts SpinSlotOptions object with stream
    const s1 = spinSlot('phoenix-megaways', 5, {
      persistentMultiplier: 2,
      stream: createSeededStream('mega-s', 'mega-c'),
    })
    const s2 = spinSlot('phoenix-megaways', 5, {
      persistentMultiplier: 2,
      stream: createSeededStream('mega-s', 'mega-c'),
    })
    expect(s1.totalPayout).toBe(s2.totalPayout)
    expect(s1.reelHeights).toEqual(s2.reelHeights)
  })
})

describe('core/gameMath boundary & invalid-input coverage', () => {
  it('verifies all 49 Roulette bet types plus unknown bet returns 0', () => {
    // All 37 straight bets
    for (let n = 0; n <= 36; n += 1) {
      expect(rouletteBetMultiplier(`number:${n}`, n)).toBe(36)
      expect(rouletteBetMultiplier(`number:${n}`, (n + 1) % 37)).toBe(0)
    }

    // Outside bets on 0 always lose
    for (const bet of [
      'red', 'black', 'even', 'odd', 'low', 'high',
      'dozen:first', 'dozen:second', 'dozen:third',
      'column:first', 'column:second', 'column:third',
    ]) {
      expect(rouletteBetMultiplier(bet, 0)).toBe(0)
    }

    // Positive hits across all 12 outside bets
    const sampleRed = [...ROULETTE_RED_NUMBERS][0]
    expect(rouletteBetMultiplier('red', sampleRed)).toBe(2)
    expect(rouletteBetMultiplier('black', 2)).toBe(2)
    expect(rouletteBetMultiplier('even', 4)).toBe(2)
    expect(rouletteBetMultiplier('odd', 5)).toBe(2)
    expect(rouletteBetMultiplier('low', 18)).toBe(2)
    expect(rouletteBetMultiplier('high', 19)).toBe(2)
    expect(rouletteBetMultiplier('dozen:first', 12)).toBe(3)
    expect(rouletteBetMultiplier('dozen:second', 24)).toBe(3)
    expect(rouletteBetMultiplier('dozen:third', 36)).toBe(3)
    expect(rouletteBetMultiplier('column:first', 1)).toBe(3)
    expect(rouletteBetMultiplier('column:second', 2)).toBe(3)
    expect(rouletteBetMultiplier('column:third', 3)).toBe(3)

    // Unknown / malformed bets never pay
    expect(rouletteBetMultiplier('invalid-bet', 7)).toBe(0)
    expect(rouletteBetMultiplier('number:99', 99)).toBe(0)
    expect(rouletteBetMultiplier('red', -1)).toBe(0)
  })

  it('sanitizes boundary, zero, negative, and NaN inputs across all pure math functions', () => {
    // Dice clamps
    expect(diceWinChance(-50, 'under')).toBe(4)
    expect(diceWinChance(200, 'under')).toBe(96)
    expect(diceWinChance(Number.NaN, 'over')).toBe(50)
    expect(diceMultiplier(96, 'under')).toBeGreaterThan(1)
    expect(evaluateDice(Number.NaN, 50, 'over').generated).toBe(0)

    // Curve endpoints
    expect(limboOutcomeFromRoll(0)).toBe(1)
    expect(limboOutcomeFromRoll(0.999999999)).toBe(10000)
    expect(evaluateLimbo(0.5, Number.NaN).target).toBeGreaterThanOrEqual(1.01)
    expect(slideOutcomeFromRoll(0)).toBe(1)
    expect(slideOutcomeFromRoll(0.999999999)).toBe(100)
    expect(evaluateSlide(0.99, 2).won).toBe(true)
    expect(crashPointFromRoll(0)).toBe(1)
    expect(crashPointFromRoll(0.999999999)).toBe(1000)
    expect(dinoCrashPointFromRoll(0)).toBe(1)
    expect(dinoCrashPointFromRoll(0.999999999)).toBe(12)

    // Pump & Drill edge inputs
    expect(pumpMultiplier('Easy', 0)).toBe(1)
    expect(pumpMultiplier('Easy', -3)).toBe(1)
    expect(pumpBurstStepFromRoll('Expert', 0)).toBeGreaterThanOrEqual(1)
    expect(pumpBurstStepFromRoll('Invalid' as never, 0.5)).toBeGreaterThanOrEqual(1)
    expect(drillMultiplier(0, 100)).toBe(1)
    expect(drillMultiplier(50, 0)).toBe(1.93)
    expect(drillCollapseDepthFromRoll(0, 100)).toBeGreaterThan(0)

    // Grid & Arcade invalid counts
    expect(combinations(5, -1)).toBe(0)
    expect(combinations(5, 6)).toBe(0)
    expect(combinations(5, 2)).toBe(10)
    expect(minesMultiplier(0, 3)).toBe(1)
    expect(minesMultiplier(-2, 3)).toBe(1)
    expect(minesMultiplier(25, 3)).toBeLessThanOrEqual(500)
    expect(TOWER_MODES.easy.multipliers).toHaveLength(8)
    expect(TOWER_MODES.medium.multipliers).toHaveLength(8)
    expect(TOWER_MODES.hard.multipliers).toHaveLength(8)
    expect(kenoPayoutMultiplier('low', 0, 0)).toBe(0)
    expect(kenoPayoutMultiplier('high', 10, -1)).toBe(0)
    expect(kenoPayoutMultiplier('high', 10, 99)).toBe(kenoPayoutMultiplier('high', 10, 10))
    expect(chickenMultiplier('Easy', 0)).toBe(1)
    expect(Object.keys(CHICKEN_SETTINGS)).toHaveLength(4)
    expect(molesMultiplier(0)).toBe(1)
    expect(lotteryMultiplier(0, false)).toBe(0)
    expect(lotteryMultiplier(0, true)).toBe(7.8)
    expect(PLINKO_LADDERS.low).toHaveLength(9)
    expect(buildWheelMultipliers(20, 'High')).toHaveLength(20)

    // Cases / Poker / Table boundary guards
    expect(computeCaseTable([])).toEqual([])
    const fallbackCase = computeCaseTable([{ id: 'z', rarity: 'Consumer', valueGc: 0 }])
    expect(fallbackCase[0].probability).toBeCloseTo(1, 8)
    expect(selectWeightedCaseEntry([{ id: 'a', rarity: 'Covert', valueGc: 10 }], 0.999).index).toBe(0)
    expect(caseRarityName('Contraband')).toBe('mythic')
    expect(caseRarityName('Industrial Grade')).toBe('uncommon')
    expect(caseRarityTier('Classified')).toBe(5)

    expect(pokerShowdownPayout(10, POKER_SEATS, 0, true)).toBe(round2(10 * POKER_SEATS * 0.99))
    expect(pokerShowdownPayout(10, POKER_SEATS, 1, false)).toBe(0)
    expect(pokerShowdownPayout(-10, POKER_SEATS, 1, true)).toBe(0)
    expect(pokerShowdownPayout(10, POKER_SEATS, 2, true)).toBe(round2((10 * POKER_SEATS * 0.99) / 2))

    expect(coinFlipStreakMultiplier(0)).toBe(1)
    expect(flipTargetMultiplier(0, 0)).toBe(1.96)
    expect(flipTargetMultiplier(5, 6)).toBe(31.36)
    expect(evaluateRps('rock', 'rock').multiplier).toBe(1)
    expect(evaluateRps('rock', 'scissors').multiplier).toBe(1.94)
    expect(evaluateRps('rock', 'paper').multiplier).toBe(0)
    expect(guessMultiplier(10)).toBe(9.7)
    expect(guessMultiplier(100)).toBe(97)
    expect(hiloStepMultiplier(0)).toBe(12.61)
    expect(hiloOddsForRank(2).higherProb).toBeGreaterThan(0.8)
    expect(evaluateHiloGuess(5, 9, 'higher')).toBe(true)
    expect(evaluateHiloGuess(9, 5, 'higher')).toBe(false)
    expect(settleCasinoWarShowdown(10, 7, 20, false)).toEqual({
      outcome: 'player',
      mainPayout: 40,
      sidePayout: 0,
    })
    expect(settleCasinoWarShowdown(7, 10, 20, true)).toEqual({
      outcome: 'dealer',
      mainPayout: 0,
      sidePayout: 0,
    })
    expect(settleCasinoWarShowdown(9, 9, 20, true)).toEqual({
      outcome: 'tie',
      mainPayout: 0,
      sidePayout: 220,
    })
    expect(settleCasinoWarBattle(10, 10, 20)).toEqual({ won: true, payout: 60 })
    expect(settleCasinoWarBattle(6, 10, 20)).toEqual({ won: false, payout: 0 })
    expect(tarotPayoutMultiplier(0, 3)).toBe(0)
    expect(tarotPayoutMultiplier(4, 5)).toBe(4.5)
    const smallBet = SIC_BO_ALL_BETS.find((b) => b.id === 'small')!
    const anyTripleBet = SIC_BO_ALL_BETS.find((b) => b.id === 'any-triple')!
    expect(evaluateSicBoBet(smallBet, [1, 1, 1])).toBe(false) // triple loses small/big
    expect(evaluateSicBoBet(anyTripleBet, [4, 4, 4])).toBe(true)

    // Baccarat simultaneous Player Pair + Banker Pair
    const bothPairs = baccaratPayoutMultiplier(
      [{ rank: '7', value: 7 }, { rank: '7', value: 7 }],
      [{ rank: '9', value: 9 }, { rank: '9', value: 9 }],
      'Banker Pair',
    )
    expect(bothPairs.playerPair).toBe(true)
    expect(bothPairs.bankerPair).toBe(true)
    expect(bothPairs.multiplier).toBe(12)
  })
})
