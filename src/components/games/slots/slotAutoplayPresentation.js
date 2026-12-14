import { formatCredits } from '../../../utils/simulationMath'
import { FEATURE_LABELS } from './slotFeaturePresentation'

/**
 * @typedef {object} AutoplayStops
 * @property {boolean} stopOnFeature
 * @property {boolean} stopOnBigWin
 * @property {number} bigWinThreshold
 * @property {boolean} stopOnLoss
 * @property {number} lossPercent
 * @property {boolean} stopOnGain
 * @property {number} gainPercent
 * @property {boolean} stopOnLossAbs
 * @property {number} lossAbs
 * @property {boolean} stopOnGainAbs
 * @property {number} gainAbs
 * @property {boolean} stopOnSingleWin
 * @property {number} singleWinAbs
 */

/**
 * @param {NonNullable<ReturnType<typeof import('./slotAccounting').getAutoplayStopReason>>} reason
 * @param {AutoplayStops} stops
 * @param {{ featureEvents: { type: string }[] }} outcome
 */
export function autoplayLimitMessage(reason, stops, outcome) {
    switch (reason) {
        case 'feature': {
            const feature = FEATURE_LABELS[outcome.featureEvents[0]?.type]
            return feature ? `feature triggered (${feature}).` : 'feature triggered.'
        }
        case 'big-win': return `win multiplier reached ${stops.bigWinThreshold}×.`
        case 'loss-percent': return `balance loss limit reached (${stops.lossPercent}%).`
        case 'gain-percent': return `balance gain limit reached (${stops.gainPercent}%).`
        case 'loss-credits': return `net loss limit reached (${formatCredits(stops.lossAbs)}).`
        case 'gain-credits': return `net gain limit reached (${formatCredits(stops.gainAbs)}).`
        case 'single-win': return `single-spin profit limit reached (${formatCredits(stops.singleWinAbs)}).`
    }
}

/**
 * List the armed guardrails in the same order as the stop summary.
 * @param {AutoplayStops} stops
 */
export function getAutoplayStopChips(stops) {
    const chips = []
    if (stops.stopOnFeature) chips.push('Feature')
    if (stops.stopOnBigWin) chips.push(`≥${stops.bigWinThreshold}×`)
    if (stops.stopOnLoss) chips.push(`−${stops.lossPercent}%`)
    if (stops.stopOnGain) chips.push(`+${stops.gainPercent}%`)
    if (stops.stopOnLossAbs && stops.lossAbs > 0) chips.push(`−${formatCredits(stops.lossAbs)}`)
    if (stops.stopOnGainAbs && stops.gainAbs > 0) chips.push(`+${formatCredits(stops.gainAbs)}`)
    if (stops.stopOnSingleWin && stops.singleWinAbs > 0) chips.push(`win ${formatCredits(stops.singleWinAbs)}`)
    return chips
}
