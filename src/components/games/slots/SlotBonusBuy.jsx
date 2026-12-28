import { X } from 'lucide-react'
import { formatCredits, round2 } from '../../../utils/simulationMath'

/** @typedef {{ id: string, label: string, costMultiplier: number, guaranteedScatters?: number, persistentMultiplier?: number }} SlotBuyTier */

/**
 * @param {{
 *     buyTiers: SlotBuyTier[], betAmount: number, approximateSpins: number,
 *     rtpDisclosure: import('./slotFeaturePresentation').SlotRtpDisclosure, funActive: boolean,
 *     onPickTier: (tier: SlotBuyTier) => void, onClose: () => void,
 * }} props
 */
export function renderSlotBonusBuy({ buyTiers, betAmount, approximateSpins, rtpDisclosure, funActive, onPickTier, onClose }) {
    return (
        <div className="slot-buy-modal" role="dialog" aria-label="Buy bonus tier" data-slot-bonus-buy>
            <header>
                <div>
                    <small className="slot-buy-eyebrow">FEATURE ACCESS</small>
                    <strong>Buy Bonus</strong>
                </div>
                <button type="button" onClick={onClose} aria-label="Close"><X size={16} /></button>
            </header>
            <p className="slot-buy-intro">Pick a tier. The cost multiplier applies to your current bet and the selected feature starts on the next spin.</p>
            <div className="slot-buy-tiers">
                {buyTiers.map(tier => {
                    const cost = round2(betAmount * tier.costMultiplier)

                    return (
                        <button key={tier.id} type="button" onClick={() => onPickTier(tier)} data-slot-buy-tier={tier.id} aria-label={`${tier.label}, costs ${formatCredits(cost)}`}>
                            <div className="slot-buy-tier-head">
                                <strong>{tier.label}</strong>
                                <span>{tier.costMultiplier}× bet</span>
                            </div>
                            <div className="slot-buy-tier-meta">
                                {tier.guaranteedScatters && <em>{tier.guaranteedScatters} scatters{approximateSpins ? ` → ~${approximateSpins} spins` : ''}</em>}
                                {tier.persistentMultiplier ? <em>+{tier.persistentMultiplier}× persistent</em> : null}
                                <em>cost {formatCredits(cost)}</em>
                            </div>
                            <div className="slot-buy-tier-ev">
                                Base-spin {rtpDisclosure.label.toLowerCase()}: {(rtpDisclosure.rtp * 100).toFixed(2)}%{funActive ? ' (Fun on)' : ' (Fun off)'}. This is not a measured bonus-buy return; a bonus purchase does not guarantee profit.
                            </div>
                        </button>
                    )
                })}
            </div>
        </div>
    )
}

/** Optional volatility picker shared by G1 bonus triggers and bonus buys. */
export function renderSlotBonusPicker({ choices = [], title = 'Choose bonus volatility', selectedId, onPick, onClose }) {
    if (!choices.length) return null
    return (
        <div className="slot-bonus-picker-modal" role="dialog" aria-modal="true" aria-label={title}>
            <header>
                <strong>{title}</strong>
                {onClose && <button type="button" onClick={onClose} aria-label="Close"><X size={16} /></button>}
            </header>
            <div className="slot-bonus-picker-options">
                {choices.map(choice => {
                    const id = choice.id || choice.choiceId
                    return (
                        <button key={id} type="button" className={selectedId === id ? 'active' : ''} onClick={() => onPick?.(id, choice)} aria-pressed={selectedId === id}>
                            <strong>{choice.label || choice.name || id}</strong>
                            {choice.description && <small>{choice.description}</small>}
                            {choice.multiplier != null && <em>{choice.multiplier}×</em>}
                        </button>
                    )
                })}
            </div>
        </div>
    )
}
