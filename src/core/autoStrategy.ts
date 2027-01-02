export type StrategyPreset = 'flat' | 'martingale' | 'paroli' | 'dalembert' | 'custom'

export interface AutoStrategyConfig {
  preset: StrategyPreset
  baseBet: number
  onWinPct?: number
  onLossPct?: number
  stopOnProfit?: number
  stopOnLoss?: number
  maxBets?: number
}

export interface AutoStrategyState {
  currentBet: number
  streak: number
  bets: number
  pnl: number
  history: number[]
  stopped: boolean
}

export function createAutoStrategyState(config: AutoStrategyConfig): AutoStrategyState {
  return { currentBet: Math.max(0, config.baseBet), streak: 0, bets: 0, pnl: 0, history: [0], stopped: false }
}

export function nextStrategyBet(state: AutoStrategyState, config: AutoStrategyConfig): number {
  if (state.stopped || (config.maxBets != null && state.bets >= config.maxBets)) return 0
  return Math.max(0, Number(state.currentBet.toFixed(2)))
}

export function recordStrategyResult(
  state: AutoStrategyState,
  config: AutoStrategyConfig,
  result: { won: boolean; profit: number },
): AutoStrategyState {
  const pnl = Number((state.pnl + result.profit).toFixed(2))
  const streak = result.won ? state.streak + 1 : 0
  let currentBet = config.baseBet
  if (config.preset === 'martingale') currentBet = result.won ? config.baseBet : state.currentBet * 2
  else if (config.preset === 'paroli') currentBet = result.won && streak < 3 ? state.currentBet * 2 : config.baseBet
  else if (config.preset === 'dalembert') currentBet = Math.max(config.baseBet, state.currentBet + (result.won ? -config.baseBet : config.baseBet))
  else if (config.preset === 'custom') currentBet = state.currentBet * (1 + ((result.won ? config.onWinPct : config.onLossPct) ?? 0) / 100)
  const bets = state.bets + 1
  const stopped = (config.stopOnProfit != null && pnl >= config.stopOnProfit) ||
    (config.stopOnLoss != null && pnl <= -Math.abs(config.stopOnLoss)) ||
    (config.maxBets != null && bets >= config.maxBets)
  return { currentBet: Number(Math.max(0, currentBet).toFixed(2)), streak, bets, pnl, history: [...state.history, pnl], stopped }
}

export function shouldStopStrategy(state: AutoStrategyState, config: AutoStrategyConfig): boolean {
  return state.stopped || (config.stopOnProfit != null && state.pnl >= config.stopOnProfit) || (config.stopOnLoss != null && state.pnl <= -Math.abs(config.stopOnLoss)) || (config.maxBets != null && state.bets >= config.maxBets)
}
