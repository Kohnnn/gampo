/** RTP-parity bonus volatility choices. These are pure data and selectors. */

export const BONUS_PICKER_CHOICES = Object.freeze([
    Object.freeze({ id: 'steady', label: 'Steady', profile: 'high-spins', spins: 12, volatilityTag: 'high-spins', wildMultiplier: 2, stickyWilds: 0, rtpParity: true }),
    Object.freeze({ id: 'balanced', label: 'Balanced', profile: 'balanced', spins: 8, volatilityTag: 'balanced', wildMultiplier: 3, stickyWilds: 3, rtpParity: true }),
    Object.freeze({ id: 'extreme', label: 'Extreme', profile: 'high-multiplier', spins: 5, volatilityTag: 'high-multiplier', wildMultiplier: 5, stickyWilds: 5, rtpParity: true }),
])

function cloneChoice(choice) {
    return { ...choice }
}

export function getBonusPickerChoices(customChoices) {
    const source = Array.isArray(customChoices) ? customChoices : customChoices?.choices
    const choices = Array.isArray(source) && source.length ? source : BONUS_PICKER_CHOICES
    return choices.map((choice, index) => ({
        id: String(choice.id || `choice-${index + 1}`),
        label: String(choice.label || choice.id || `Choice ${index + 1}`),
        spins: Math.max(1, Math.floor(Number(choice.spins) || 1)),
        profile: String(choice.profile || choice.volatilityTag || 'balanced'),
        volatilityTag: String(choice.volatilityTag || choice.profile || 'balanced'),
        wildMultiplier: Math.max(1, Number(choice.wildMultiplier) || 1),
        stickyWilds: Math.max(0, Math.floor(Number(choice.stickyWilds) || 0)),
        rtpParity: choice.rtpParity !== false,
    }))
}

export function createBonusPicker(customChoices) {
    return { choices: getBonusPickerChoices(customChoices) }
}

export function resolveBonusChoice(choiceId, customChoices) {
    if (choiceId && typeof choiceId === 'object') {
        customChoices = choiceId.choices || customChoices
        choiceId = choiceId.bonusChoiceId || choiceId.id
    }
    const choices = getBonusPickerChoices(customChoices)
    const aliases = {
        'high-spins': 'steady',
        'high-multiplier': 'extreme',
        steady: 'steady',
        balanced: 'balanced',
        extreme: 'extreme',
    }
    const normalizedId = aliases[String(choiceId)] || choiceId
    const selected = choices.find(choice => choice.id === normalizedId || choice.profile === choiceId || choice.volatilityTag === choiceId) || choices[0]
    return cloneChoice(selected)
}
