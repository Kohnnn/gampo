export type StrategyPreset = 'flat' | 'martingale' | 'paroli' | 'dalembert' | 'custom'

export type AutoStrategyStopReason =
  | 'stop-profit'
  | 'stop-loss'
  | 'max-bets'
  | 'insufficient-balance'
  | null

export interface AutoStrategyConfig {
  preset: StrategyPreset
  baseBet: number
  onWinPct?: number
  onLossPct?: number
  stopOnProfit?: number
  stopOnLoss?: number
  maxBets?: number
  maxStake?: number
}

export interface AutoStrategyState {
  currentBet: number
  streak: number
  lossStreak: number
  wins: number
  losses: number
  bets: number
  pnl: number
  peakPnl: number
  maxDrawdown: number
  history: number[]
  stopped: boolean
  stopReason: AutoStrategyStopReason
}

export interface StrategyPresetMeta {
  id: StrategyPreset
  label: string
  shortLabel: string
  description: string
}

export const STRATEGY_PRESETS: readonly StrategyPresetMeta[] = [
  {
    id: 'flat',
    label: 'Flat',
    shortLabel: 'Flat',
    description: 'Constant base practice stake every round.',
  },
  {
    id: 'martingale',
    label: 'Martingale (2× Loss)',
    shortLabel: 'Martingale',
    description: 'Double stake after a loss; reset to base stake on win.',
  },
  {
    id: 'paroli',
    label: 'Paroli (2× Win / 3× Cap)',
    shortLabel: 'Paroli',
    description: 'Double stake on wins up to a 3-win cap, then reset.',
  },
  {
    id: 'dalembert',
    label: "D'Alembert (+1u / -1u)",
    shortLabel: "D'Alembert",
    description: 'Step up +1 base unit on loss, step down -1 unit on win.',
  },
  {
    id: 'custom',
    label: 'Custom (On-Win % / On-Loss %)',
    shortLabel: 'Custom',
    description: 'Adjust stake by custom percentage on win or loss.',
  },
] as const

const MAX_HISTORY_POINTS = 120

function toCents(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 100) / 100
}

export function clampStrategyStake(stake: number, balance: number, minStake = 1): number {
  const safeBalance = Number.isFinite(balance) ? Math.max(0, balance) : 0
  if (safeBalance < minStake) return 0
  const safeStake = Number.isFinite(stake) ? stake : minStake
  return toCents(Math.min(safeBalance, Math.max(minStake, safeStake)))
}

export function resolveStopReason(
  pnl: number,
  bets: number,
  config: AutoStrategyConfig,
): AutoStrategyStopReason {
  if (config.stopOnProfit != null && config.stopOnProfit > 0 && pnl >= config.stopOnProfit) {
    return 'stop-profit'
  }
  if (
    config.stopOnLoss != null &&
    config.stopOnLoss > 0 &&
    pnl <= -Math.abs(config.stopOnLoss)
  ) {
    return 'stop-loss'
  }
  if (config.maxBets != null && config.maxBets > 0 && bets >= config.maxBets) {
    return 'max-bets'
  }
  return null
}

export function getStopReasonLabel(reason: AutoStrategyStopReason): string {
  switch (reason) {
    case 'stop-profit':
      return 'Stop-Profit Hit'
    case 'stop-loss':
      return 'Stop-Loss Hit'
    case 'max-bets':
      return 'Max Bets Reached'
    case 'insufficient-balance':
      return 'Insufficient Balance'
    default:
      return ''
  }
}

export function createAutoStrategyState(config: AutoStrategyConfig): AutoStrategyState {
  const safeBase = toCents(Math.max(0, config.baseBet))
  return {
    currentBet: safeBase,
    streak: 0,
    lossStreak: 0,
    wins: 0,
    losses: 0,
    bets: 0,
    pnl: 0,
    peakPnl: 0,
    maxDrawdown: 0,
    history: [0],
    stopped: false,
    stopReason: null,
  }
}

export function nextStrategyBet(state: AutoStrategyState, config: AutoStrategyConfig): number {
  if (shouldStopStrategy(state, config)) return 0
  const raw = Math.max(0, state.currentBet)
  const bounded =
    config.maxStake != null && config.maxStake > 0 ? Math.min(config.maxStake, raw) : raw
  return toCents(bounded)
}

export function recordStrategyResult(
  state: AutoStrategyState,
  config: AutoStrategyConfig,
  result: { won: boolean; profit: number },
): AutoStrategyState {
  const safeBase = Math.max(0, Number.isFinite(config.baseBet) ? config.baseBet : 0)
  const profit = Number.isFinite(result.profit) ? result.profit : 0
  const pnl = toCents(state.pnl + profit)
  const peakPnl = Math.max(state.peakPnl, pnl)
  const drawdown = toCents(Math.max(0, peakPnl - pnl))
  const maxDrawdown = Math.max(state.maxDrawdown, drawdown)
  const streak = result.won ? state.streak + 1 : 0
  const lossStreak = result.won ? 0 : state.lossStreak + 1
  const wins = state.wins + (result.won ? 1 : 0)
  const losses = state.losses + (result.won ? 0 : 1)

  let currentBet = safeBase
  if (config.preset === 'martingale') {
    currentBet = result.won ? safeBase : state.currentBet * 2
  } else if (config.preset === 'paroli') {
    currentBet = result.won && streak % 3 !== 0 ? state.currentBet * 2 : safeBase
  } else if (config.preset === 'dalembert') {
    currentBet = Math.max(
      safeBase,
      state.currentBet + (result.won ? -safeBase : safeBase),
    )
  } else if (config.preset === 'custom') {
    const pct = (result.won ? config.onWinPct : config.onLossPct) ?? 0
    const safePct = Number.isFinite(pct) ? pct : 0
    currentBet = state.currentBet * (1 + safePct / 100)
  }

  if (config.maxStake != null && config.maxStake > 0) {
    currentBet = Math.min(config.maxStake, currentBet)
  }

  const bets = state.bets + 1
  const stopReason = resolveStopReason(pnl, bets, config)
  const stopped = stopReason !== null

  return {
    currentBet: toCents(Math.max(0, currentBet)),
    streak,
    lossStreak,
    wins,
    losses,
    bets,
    pnl,
    peakPnl,
    maxDrawdown,
    history: [...state.history, pnl].slice(-MAX_HISTORY_POINTS),
    stopped,
    stopReason,
  }
}

export function shouldStopStrategy(state: AutoStrategyState, config: AutoStrategyConfig): boolean {
  return state.stopped || resolveStopReason(state.pnl, state.bets, config) !== null
}
