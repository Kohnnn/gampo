import { getFeatureContract } from '../../../data/slotFeatureContracts'
import { buildPaytable } from './slotPaytable'

/** @typedef {ReturnType<typeof import('./slotFactory').getSlotTemplate>} EngineSlotTemplate */
/** @typedef {EngineSlotTemplate & { symbols: (EngineSlotTemplate['symbols'][number] & { tokenLabel?: string })[] }} SlotTemplate */
/** @typedef {ReturnType<typeof import('./slotWinPresentation').getSlotRtpDisclosure>} SlotRtpDisclosure */
/** @typedef {(typeof import('../../../data/slotFeatureContracts').SLOT_FEATURE_CONTRACTS)[keyof typeof import('../../../data/slotFeatureContracts').SLOT_FEATURE_CONTRACTS] & { howToPlay?: string[] }} SlotFeatureContract */
/** @typedef {{ type: string, label?: string, freeSpins?: number, columns?: number[] }} SlotFeatureEvent */

/** @type {Readonly<Partial<Record<string, string>>>} */
export const FEATURE_LABELS = {
    'coin-meter': 'Coin meter',
    'coin-meter-fill': 'Vault burst',
    'free-spins': 'Free spins',
    wilds: 'Wild pulse',
    'expanding-wilds': 'Expanding wild',
    'stacked-wild': 'Wild reel',
    'scarab-respin': 'Scarab respin',
    jackpot: 'Jackpot',
    'persistent-multiplier': 'Persistent ×',
    cascade: 'Cascade',
    'money-collect': 'Money collect',
    mystery: 'Mystery',
    'multiplier-zone': 'Multiplier zone',
    'multiplier-wheel': 'Wheel',
    'hold-and-respin': 'Hold & respin',
    'hold-and-spin': 'Hold & spin',
    'duel-reels': 'VS duel reels',
    'bonus-picker': 'Bonus choice',
}

/**
 * Generate plain-language education unless the template supplies explicit steps.
 * @param {SlotTemplate} config
 * @param {SlotFeatureContract | null} contract
 * @param {SlotRtpDisclosure} rtpDisclosure
 */
function buildHowToPlay(config, contract, rtpDisclosure) {
    if (Array.isArray(contract?.howToPlay) && contract.howToPlay.length) return contract.howToPlay
    const f = config.features || {}
    const evalType = config.layout?.evaluation
    const steps = []
    steps.push('Pick your bet, then press spin — every spin is independent and uses the same odds a real machine would.')
    if (evalType === 'cluster') {
        steps.push(`Win by landing groups of ${config.features?.clusterMin || 5}+ matching symbols touching anywhere on the grid — no paylines.`)
    } else if (evalType === 'ways') {
        steps.push('Win when matching symbols line up from the left on adjacent reels — any position counts, so there are many ways to win.')
    } else if (evalType === 'megaways') {
        const columnRows = config.layout?.columnRows
        const ways = Array.isArray(columnRows) && columnRows.length
            ? columnRows.reduce((m, v) => m * v, 1)
            : 0
        steps.push(ways
            ? `Each reel shows a different number of symbols, so there are ${ways.toLocaleString()} ways to win — match symbols left-to-right on adjacent reels.`
            : 'Each reel shows a different number of symbols, giving far more ways to win than fixed lines — match symbols left-to-right on adjacent reels.')
    } else if (evalType === 'pay-anywhere') {
        steps.push('Matching symbols pay from anywhere on the screen — you do not need them on a line.')
    } else {
        steps.push('Win when matching symbols land on a payline reading left-to-right.')
    }
    if (f.cascade) steps.push('Winning symbols clear and new ones drop in, so one spin can pay several times in a row.')
    if (f.scatter) {
        const n = f.scatter.trigger || 3
        const fs = f.scatter.awardFreeSpins
        steps.push(`Land ${n}+ scatter symbols to ${fs ? `trigger ${fs} free spins` : 'trigger the bonus feature'}.`)
    }
    if (f.coinMeter) steps.push('Collect coin symbols to fill the meter — filling it unlocks the bonus.')
    if (f.holdAndRespin) steps.push('In the hold & respin feature, money symbols lock in place while the rest respin.')
    if (f.holdAndSpin) steps.push('Hold & Spin locks coin, collector, doubler, and jackpot cells for three respins. New locks reset the count.')
    if (f.duelReels) steps.push('A VS symbol opens a full-column duel. The higher deterministic multiplier applies to wins crossing that reel.')
    if (f.anteBet) steps.push('The ante setting costs 1.25× the displayed stake and doubles the scatter weighting for that spin.')
    if (f.bonusPicker) steps.push('When the bonus opens, choose Steady, Balanced, or Extreme. Each choice keeps the configured RTP parity while changing the bonus shape.')
    if (f.multiplierWheel) steps.push('Trigger the wheel to win a random multiplier applied to your win.')
    if (f.buyBonus) steps.push('Prefer not to wait? Buy the bonus directly for a fixed multiple of your bet.')
    steps.push(rtpDisclosure.rtp < 1
        ? 'The configured nominal return is below the stake over many spins. Short-run results can differ sharply.'
        : 'Fun mode boosts the configured nominal return. It does not guarantee a profit on any spin or session.')
    return steps
}

/**
 * Derive the same education from the engine configuration on desktop and mobile.
 * @param {SlotTemplate} config
 * @param {SlotRtpDisclosure} rtpDisclosure
 */
export function buildSlotContractView(config, rtpDisclosure) {
    const contract = getFeatureContract(config.id)
    const fullPaytable = buildPaytable(config)
    let maxWin = '—'
    if (fullPaytable.maxWin) {
        maxWin = `${fullPaytable.maxWin.toLocaleString()}×`
    } else {
        const topPay = fullPaytable.rows[0]?.pays?.at(-1)?.multiplier || 0
        const featureFactor = config.features?.multiplierWheel ? 60
            : config.features?.persistentMultiplier ? 50
            : config.features?.cascade ? 40
            : config.features?.holdAndRespin ? 30
            : 20
        const estimate = topPay > 0 ? Math.round(topPay * featureFactor) : 0
        if (estimate) maxWin = `~${estimate.toLocaleString()}×`
    }
    return { contract, fullPaytable, maxWin, steps: buildHowToPlay(config, contract, rtpDisclosure) }
}

/** @param {SlotTemplate['layout']['evaluation']} evaluation */
export function evaluationLabel(evaluation) {
    if (evaluation === 'cluster') return 'Cluster pays'
    if (evaluation === 'megaways') return 'Megaways'
    if (evaluation === 'pay-anywhere') return 'Pay anywhere'
    if (evaluation === 'ways') return 'Ways pays'
    return 'Line pays'
}

/**
 * Wanted announces its mystery result in the stage header, including fullscreen.
 * @param {string} templateId
 * @param {readonly SlotFeatureEvent[] | undefined} events
 * @param {boolean} running
 */
export function getVisibleFeatureEvents(templateId, events, running) {
    if (running || !events?.length) return []
    return (templateId === 'wanted-revelation' ? events.filter(event => event.type !== 'mystery') : events).slice(0, 3)
}

/**
 * Raw bet-multiplier subtotal through the currently displayed tumble frame, not paid credits.
 * @param {readonly ({ stepPayout?: number | string | null } | null)[] | undefined} frames
 * @param {number} stepIndex
 */
export function getCascadeReplaySubtotal(frames, stepIndex) {
    if (!frames?.length || stepIndex < 0) return 0
    let subtotal = 0
    const end = Math.min(stepIndex + 1, frames.length)
    for (let index = 0; index < end; index += 1) {
        const payout = Number(frames[index]?.stepPayout)
        if (Number.isFinite(payout)) subtotal += payout
    }
    return subtotal
}
