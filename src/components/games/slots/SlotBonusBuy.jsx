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
export function renderSlotBonusPicker({ choices = [], title = 'Choose bonus volatility', selectedId, onPick, onClose, pickerRef }) {
    if (!choices.length) return null
    const copy = {
        steady: '12 spins · 2× wild · measured pace',
        balanced: '8 spins · 3× sticky wilds · even profile',
        extreme: '5 spins · 5× sticky wilds · peak variance',
    }
    return (
        <div className="slot-bonus-picker-modal" data-slot-bonus-picker ref={pickerRef} role="dialog" aria-modal="true" aria-label={title} aria-labelledby="slot-bonus-picker-title" aria-describedby="slot-bonus-picker-note" tabIndex={-1}>
            <header className="slot-bonus-picker-head">
                <div>
                    <small className="slot-bonus-picker-kicker">BONUS VOLATILITY</small>
                    <strong id="slot-bonus-picker-title">{title}</strong>
                </div>
                {onClose && <button type="button" className="slot-bonus-picker-close" onClick={onClose} aria-label="Skip bonus volatility choice and use the default"><X size={16} /></button>}
            </header>
            <p id="slot-bonus-picker-note" className="slot-bonus-picker-note">Choose the shape of the feature. Every option preserves the configured RTP parity.</p>
            <div className="slot-bonus-picker-options">
                {choices.map(choice => {
                    const id = choice.id || choice.choiceId
                    const detail = copy[id] || `${choice.spins || 0} spins · ${choice.wildMultiplier || choice.multiplier || 1}× wild`
                    return (
                        <button
                            key={id}
                            type="button"
                            className={`slot-bonus-picker-choice ${selectedId === id ? 'active' : ''}`}
                            onClick={() => onPick?.(id, choice)}
                            aria-pressed={selectedId === id}
                            aria-label={`${choice.label || choice.name || id}, ${detail}`}
                            data-slot-bonus-choice={id}
                        >
                            <span className="slot-bonus-picker-choice-top"><strong>{choice.label || choice.name || id}</strong><i aria-hidden="true">↗</i></span>
                            <small>{choice.description || detail}</small>
                            <em>{choice.spins} spins <b>·</b> {choice.wildMultiplier}× wild{choice.stickyWilds ? ` · ${choice.stickyWilds} sticky` : ''}</em>
                        </button>
                    )
                })}
            </div>
            {onClose && <button type="button" className="slot-bonus-picker-skip" onClick={onClose}>Skip choice · use Balanced</button>}
        </div>
    )
}
