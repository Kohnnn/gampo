import { round2 } from '../../../utils/simulationMath.js'
import { MAX_FREE_SPINS_PER_SESSION } from './slotConstants'

export const ANTE_BET_COST_MULTIPLIER = 1.25
export const ANTE_BET_SCATTER_WEIGHT_BOOST = 2

/**
 * Return the configured ante terms without mutating a slot template.
 * The helper is deliberately pure so the live controller and calibration code
 * can share the same credit calculation.
 */
export function getAnteBetConfig(config = {}) {
    const configured = config.features?.anteBet || {}
    return {
        costMultiplier: Number(configured.costMultiplier) > 0
            ? Number(configured.costMultiplier)
            : ANTE_BET_COST_MULTIPLIER,
        scatterWeightBoost: Number(configured.scatterWeightBoost) > 0
            ? Number(configured.scatterWeightBoost)
            : ANTE_BET_SCATTER_WEIGHT_BOOST,
    }
}

/**
 * Calculate the exact stake for a round. `baseBet` is the displayed stake,
 * while `anteBet` adds the configured 1.25x cost when enabled.
 */
export function calculateSpinStake({ baseBet = 0, anteBet = false, config = {} } = {}) {
    const base = Math.max(0, Number(baseBet) || 0)
    const terms = getAnteBetConfig(config)
    const stake = anteBet ? base * terms.costMultiplier : base
    return {
        baseBet: round2(base),
        stake: round2(stake),
        anteBet: Boolean(anteBet),
        costMultiplier: anteBet ? terms.costMultiplier : 1,
        scatterWeightBoost: anteBet ? terms.scatterWeightBoost : 1,
    }
}

export const getAnteBetStake = calculateSpinStake
export const applyAnteBetAccounting = calculateSpinStake

export function applyFreeSpinAward(session, rawAward) {
    return Math.max(0, Math.min(rawAward, MAX_FREE_SPINS_PER_SESSION - (session?.totalAwarded || 0)))
}

export function getAutoplayStopReason({ baseline, settledBalance, outcome, stops }) {
    const net = settledBalance - baseline
    const spinProfit = Number(outcome?.profit) || 0

    if (stops.stopOnFeature && outcome?.featureEvents?.length) return 'feature'
    if (stops.stopOnBigWin && outcome?.multiplier >= stops.bigWinThreshold) return 'big-win'
    if (stops.stopOnLoss && settledBalance <= baseline * (1 - stops.lossPercent / 100)) return 'loss-percent'
    if (stops.stopOnGain && settledBalance >= baseline * (1 + stops.gainPercent / 100)) return 'gain-percent'
    if (stops.stopOnLossAbs && stops.lossAbs > 0 && net <= -stops.lossAbs) return 'loss-credits'
    if (stops.stopOnGainAbs && stops.gainAbs > 0 && net >= stops.gainAbs) return 'gain-credits'
    if (stops.stopOnSingleWin && stops.singleWinAbs > 0 && spinProfit >= stops.singleWinAbs) return 'single-win'
    return null
}

