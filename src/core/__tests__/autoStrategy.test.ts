import { describe, expect, it } from 'vitest'
import { createAutoStrategyState, nextStrategyBet, recordStrategyResult } from '../autoStrategy'
describe('auto strategy', () => {
 it('martingale doubles losses and resets wins', () => { const c={preset:'martingale' as const,baseBet:10}; let s=createAutoStrategyState(c); expect(nextStrategyBet(s,c)).toBe(10); s=recordStrategyResult(s,c,{won:false,profit:-10}); expect(s.currentBet).toBe(20); s=recordStrategyResult(s,c,{won:true,profit:20}); expect(s.currentBet).toBe(10) })
 it('paroli caps at three wins', () => { const c={preset:'paroli' as const,baseBet:5}; let s=createAutoStrategyState(c); s=recordStrategyResult(s,c,{won:true,profit:5}); s=recordStrategyResult(s,c,{won:true,profit:10}); s=recordStrategyResult(s,c,{won:true,profit:20}); expect(s.currentBet).toBe(5) })
 it('stops at configured loss', () => { const c={preset:'flat' as const,baseBet:10,stopOnLoss:10}; let s=createAutoStrategyState(c); s=recordStrategyResult(s,c,{won:false,profit:-10}); expect(s.stopped).toBe(true); expect(nextStrategyBet(s,c)).toBe(0) })
})
