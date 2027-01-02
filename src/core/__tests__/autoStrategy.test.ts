import { describe, expect, it } from 'vitest'
import {
  clampStrategyStake,
  createAutoStrategyState,
  getStopReasonLabel,
  nextStrategyBet,
  recordStrategyResult,
  shouldStopStrategy,
  type AutoStrategyConfig,
} from '../autoStrategy'

describe('auto strategy engine', () => {
  it('flat keeps base stake constant and tracks wins, losses, and P&L sparkline history', () => {
    const config: AutoStrategyConfig = { preset: 'flat', baseBet: 15 }
    let state = createAutoStrategyState(config)
    expect(nextStrategyBet(state, config)).toBe(15)
    expect(state.history).toEqual([0])

    state = recordStrategyResult(state, config, { won: true, profit: 15 })
    expect(state.currentBet).toBe(15)
    expect(state.wins).toBe(1)
    expect(state.losses).toBe(0)
    expect(state.streak).toBe(1)
    expect(state.lossStreak).toBe(0)
    expect(state.pnl).toBe(15)

    state = recordStrategyResult(state, config, { won: false, profit: -15 })
    expect(state.currentBet).toBe(15)
    expect(state.wins).toBe(1)
    expect(state.losses).toBe(1)
    expect(state.streak).toBe(0)
    expect(state.lossStreak).toBe(1)
    expect(state.pnl).toBe(0)
    expect(state.maxDrawdown).toBe(15)
    expect(state.history).toEqual([0, 15, 0])
  })

  it('martingale doubles losses and resets wins', () => {
    const c: AutoStrategyConfig = { preset: 'martingale', baseBet: 10 }
    let s = createAutoStrategyState(c)
    expect(nextStrategyBet(s, c)).toBe(10)
    s = recordStrategyResult(s, c, { won: false, profit: -10 })
    expect(s.currentBet).toBe(20)
    s = recordStrategyResult(s, c, { won: false, profit: -20 })
    expect(s.currentBet).toBe(40)
    s = recordStrategyResult(s, c, { won: true, profit: 40 })
    expect(s.currentBet).toBe(10)
  })

  it('paroli doubles wins and caps/resets every three consecutive wins', () => {
    const c: AutoStrategyConfig = { preset: 'paroli', baseBet: 5 }
    let s = createAutoStrategyState(c)
    s = recordStrategyResult(s, c, { won: true, profit: 5 })
    expect(s.currentBet).toBe(10)
    s = recordStrategyResult(s, c, { won: true, profit: 10 })
    expect(s.currentBet).toBe(20)
    s = recordStrategyResult(s, c, { won: true, profit: 20 })
    expect(s.currentBet).toBe(5)
    // Next cycle starts cleanly on a 4th win
    s = recordStrategyResult(s, c, { won: true, profit: 5 })
    expect(s.currentBet).toBe(10)
    s = recordStrategyResult(s, c, { won: false, profit: -10 })
    expect(s.currentBet).toBe(5)
  })

  it("D'Alembert steps up by 1 base unit on loss and down by 1 unit on win with base floor", () => {
    const c: AutoStrategyConfig = { preset: 'dalembert', baseBet: 10 }
    let s = createAutoStrategyState(c)
    s = recordStrategyResult(s, c, { won: false, profit: -10 })
    expect(s.currentBet).toBe(20)
    s = recordStrategyResult(s, c, { won: false, profit: -20 })
    expect(s.currentBet).toBe(30)
    s = recordStrategyResult(s, c, { won: true, profit: 30 })
    expect(s.currentBet).toBe(20)
    s = recordStrategyResult(s, c, { won: true, profit: 20 })
    expect(s.currentBet).toBe(10)
    // Floor at baseBet
    s = recordStrategyResult(s, c, { won: true, profit: 10 })
    expect(s.currentBet).toBe(10)
  })

  it('custom preset adjusts stake by onWinPct and onLossPct and obeys maxStake cap', () => {
    const c: AutoStrategyConfig = {
      preset: 'custom',
      baseBet: 20,
      onWinPct: -25,
      onLossPct: 50,
      maxStake: 35,
    }
    let s = createAutoStrategyState(c)
    s = recordStrategyResult(s, c, { won: false, profit: -20 })
    expect(s.currentBet).toBe(30)
    s = recordStrategyResult(s, c, { won: false, profit: -30 })
    expect(s.currentBet).toBe(35)
    s = recordStrategyResult(s, c, { won: true, profit: 35 })
    expect(s.currentBet).toBe(26.25)
  })

  it('stops accurately on stopOnProfit, stopOnLoss, and maxBets with explicit stopReason', () => {
    const lossCfg: AutoStrategyConfig = { preset: 'flat', baseBet: 10, stopOnLoss: 10 }
    let s = createAutoStrategyState(lossCfg)
    s = recordStrategyResult(s, lossCfg, { won: false, profit: -10 })
    expect(s.stopped).toBe(true)
    expect(s.stopReason).toBe('stop-loss')
    expect(getStopReasonLabel(s.stopReason)).toBe('Stop-Loss Hit')
    expect(shouldStopStrategy(s, lossCfg)).toBe(true)
    expect(nextStrategyBet(s, lossCfg)).toBe(0)

    const profitCfg: AutoStrategyConfig = { preset: 'flat', baseBet: 10, stopOnProfit: 25 }
    let p = createAutoStrategyState(profitCfg)
    p = recordStrategyResult(p, profitCfg, { won: true, profit: 15 })
    expect(p.stopped).toBe(false)
    p = recordStrategyResult(p, profitCfg, { won: true, profit: 10 })
    expect(p.stopped).toBe(true)
    expect(p.stopReason).toBe('stop-profit')
    expect(getStopReasonLabel(p.stopReason)).toBe('Stop-Profit Hit')
    expect(nextStrategyBet(p, profitCfg)).toBe(0)

    const maxCfg: AutoStrategyConfig = { preset: 'flat', baseBet: 10, maxBets: 2 }
    let m = createAutoStrategyState(maxCfg)
    m = recordStrategyResult(m, maxCfg, { won: true, profit: 5 })
    expect(m.stopped).toBe(false)
    m = recordStrategyResult(m, maxCfg, { won: false, profit: -10 })
    expect(m.stopped).toBe(true)
    expect(m.stopReason).toBe('max-bets')
    expect(getStopReasonLabel(m.stopReason)).toBe('Max Bets Reached')
    expect(nextStrategyBet(m, maxCfg)).toBe(0)
  })

  it('clamps stakes cleanly within [1, balance] and returns 0 when balance is below minimum', () => {
    expect(clampStrategyStake(50, 200)).toBe(50)
    expect(clampStrategyStake(500, 120)).toBe(120)
    expect(clampStrategyStake(0.25, 120)).toBe(1)
    expect(clampStrategyStake(10, 0.5)).toBe(0)
    expect(clampStrategyStake(Number.NaN, 100)).toBe(1)
  })
})
