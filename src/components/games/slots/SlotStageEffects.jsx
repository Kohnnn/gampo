import { winCelebrationTier } from './slotWinPresentation'
import { formatCredits } from '../../../utils/simulationMath'

/** @typedef {{ trigger: number }} TriggeredEffect */
/** @typedef {{ label: string, kind?: string } & TriggeredEffect} LabelledEffect */
/** @typedef {{ id: string, label: string }} MysteryReveal */
/** @typedef {ReturnType<typeof import('./slotBonusCinematics').getBonusCinematic> & TriggeredEffect} BonusCinematic */
/** @typedef {{ totalWin: number, played: number, totalAwarded: number, retriggers: number, baseBet: number } & TriggeredEffect} BonusEndBanner */

/**
 * @param {{
 *     running: boolean, reduceMotion: boolean, templateId: string,
 *     bonusCine: BonusCinematic | null, eventFlash: LabelledEffect | null,
 *     featureAnnounce: LabelledEffect | null, coinShower: TriggeredEffect | null,
 *     nearMiss: (TriggeredEffect & { hits: number, need: number }) | null, mysteryReveal: MysteryReveal | null,
 * }} props
 */
export function SlotWinTierCelebration({ multiplier = 0, amount = 0, trigger = 0, reduceMotion = false, onSkip }) {
    const tier = winCelebrationTier(multiplier)
    if (!tier.label || !trigger) return null
    return (
        <div
            className={`slot-win-tier-celebration tier-${tier.id}`}
            key={`win-tier-${trigger}`}
            role="status"
            aria-live="polite"
            aria-label={`${tier.label}, ${formatCredits(amount)}, ${multiplier.toFixed(2)} times the bet`}
            data-win-tier={tier.id}
            data-win-trigger={trigger}
            data-slot-effect="win-celebration"
            tabIndex={0}
            onKeyDown={event => {
                if (event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter') {
                    event.preventDefault()
                    onSkip?.()
                }
            }}
        >
            {!reduceMotion && <span className="slot-win-burst" aria-hidden="true">{Array.from({ length: 8 }).map((_, index) => <i key={index} style={{ '--burst-i': index }} />)}</span>}
            {!reduceMotion && (
                <span className="slot-win-multiplier-float" aria-hidden="true" data-win-multiplier={multiplier}>
                    {Array.from({ length: 5 }).map((_, index) => (
                        <i key={index} style={{ '--float-i': index }} />
                    ))}
                    <b>×{multiplier.toFixed(2)}</b>
                </span>
            )}
            <span className="slot-win-tier-celebration-kicker">{tier.label}</span>
            <strong>{formatCredits(amount)}</strong>
            <small>{multiplier.toFixed(2)}×</small>
            <button type="button" className="slot-win-tier-skip" onClick={onSkip} aria-label="Skip win celebration">Skip <kbd>Space</kbd></button>
        </div>
    )
}

export function renderSlotStageEffects({ running, reduceMotion, templateId, bonusCine, eventFlash, featureAnnounce, coinShower, nearMiss, mysteryReveal, winTierMultiplier = 0, winAmount = 0, winTrigger = 0, onSkipWin }) {
    return (
        <>
            {!running && winTierMultiplier >= 15 && (
                <SlotWinTierCelebration
                    multiplier={winTierMultiplier}
                    amount={winAmount}
                    trigger={winTrigger}
                    reduceMotion={reduceMotion}
                    onSkip={onSkipWin}
                />
            )}
            {bonusCine && !running && (
                <div
                    className={`slot-bonus-cine cine-${bonusCine.family}`}
                    key={`cine-${bonusCine.trigger}`}
                    data-slot-effect="bonus-cinematic"
                    style={bonusCine.accent ? { '--slot-accent': bonusCine.accent } : undefined}
                    aria-hidden="true"
                >
                    <div className="slot-bonus-cine-veil" />
                    <div className="slot-bonus-cine-gate slot-bonus-cine-gate-left" />
                    <div className="slot-bonus-cine-gate slot-bonus-cine-gate-right" />
                    <div className="slot-bonus-cine-sweep" />
                    <div className="slot-bonus-cine-core">
                        <span className="slot-bonus-cine-glyph">{bonusCine.glyph}</span>
                        <span className="slot-bonus-cine-eyebrow">{bonusCine.eyebrow}</span>
                        <strong className="slot-bonus-cine-title">{bonusCine.title}</strong>
                        <em className="slot-bonus-cine-caption">{bonusCine.caption}</em>
                        <i className="slot-bonus-cine-spins">{bonusCine.spinsLabel}</i>
                    </div>
                </div>
            )}

            {eventFlash && !running && (
                <div className={`slot-event-flash ${eventFlash.kind === 'jackpot' ? 'is-jackpot' : ''}`} key={`flash-${eventFlash.trigger}`} data-slot-effect="event-flash" aria-hidden="true">
                    {eventFlash.kind === 'jackpot' && !reduceMotion && <span className="slot-event-flash-rays" />}
                    <strong>{eventFlash.label}</strong>
                </div>
            )}

            {featureAnnounce && !running && (
                <div
                    className={`slot-feature-announce kind-${featureAnnounce.kind}`}
                    key={`feat-${featureAnnounce.trigger}`}
                    data-slot-effect="feature-announce"
                    aria-hidden="true"
                >
                    <strong>{featureAnnounce.label}</strong>
                </div>
            )}

            {coinShower && !running && (
                <div className="slot-coin-shower" key={`coins-${coinShower.trigger}`} data-slot-effect="coin-shower" aria-hidden="true">
                    {Array.from({ length: 18 }).map((_, i) => (
                        <i
                            key={i}
                            className="slot-coin"
                            style={{
                                '--coin-x': `${(i * 53) % 100}%`,
                                '--coin-delay': `${(i % 6) * 80}ms`,
                                '--coin-dur': `${900 + (i % 5) * 130}ms`,
                            }}
                        />
                    ))}
                </div>
            )}

            {nearMiss && !running && (
                <div className="slot-near-miss" key={`near-${nearMiss.trigger}`} data-slot-effect="near-miss" aria-hidden="true">
                    <span>So close</span>
                    <strong>{nearMiss.hits} / {nearMiss.need}</strong>
                    <em>bonus just missed</em>
                </div>
            )}

            {mysteryReveal && !running && templateId !== 'wanted-revelation' && (
                <div className="slot-mystery-overlay" key={mysteryReveal.id}>
                    <span>Mystery reveals</span>
                    <strong>{mysteryReveal.label}</strong>
                </div>
            )}
        </>
    )
}

/**
 * @param {{ bonusEndBanner: BonusEndBanner, reduceMotion: boolean }} props
 */
export function renderSlotBonusEnd({ bonusEndBanner, reduceMotion }) {
    const { baseBet, totalWin } = bonusEndBanner
    const multiplier = baseBet > 0 ? totalWin / baseBet : 0
    const bigWin = multiplier >= 20
    return (
        <div
            className={`slot-bonus-end-banner ${bigWin ? 'is-bigwin' : ''}`}
            key={bonusEndBanner.trigger}
            role="status"
        >
            {!reduceMotion && bigWin && (
                <span className="slot-bonus-end-coins" aria-hidden>
                    {Array.from({ length: 14 }).map((_, i) => (
                        <i key={i} style={{ '--i': i, left: `${(i * 7 + 4) % 96}%`, animationDelay: `${(i % 7) * 90}ms` }} />
                    ))}
                </span>
            )}
            <span className="slot-bonus-end-kicker">{bigWin ? 'Huge bonus!' : 'Bonus complete'}</span>
            <strong>{formatCredits(totalWin)}</strong>
            <em>{bonusEndBanner.played} of {bonusEndBanner.totalAwarded} spins{bonusEndBanner.retriggers > 0 ? ` · ${bonusEndBanner.retriggers}× retrigger` : ''} · Already credited across spins</em>
            {baseBet > 0 && (
                <i className="slot-bonus-end-mult">{multiplier.toFixed(2)}× of bet</i>
            )}
        </div>
    )
}

/** @typedef {ReturnType<typeof import('./slotsMotion').buildCascadeLadderSteps>[number]} CascadeLadderStep */

/**
 * @param {{
 *     cascadeActiveStep: CascadeLadderStep | null, cascadeLadderSteps: CascadeLadderStep[],
 *     cascadeStepIndex: number, cascadeLivePayout: number,
 * }} props
 */
export function SlotCascadeReplay({ cascadeActiveStep, cascadeLadderSteps, cascadeStepIndex, cascadeLivePayout }) {
    return (
        <>
        {/* S1 cascade half: per-step multiplier pulse + per-step payout
            running total. Renders while the cascade timeline is mid-replay
            (cascadeStepIndex >= 0). Reduced-motion collapses the helper
            output to a single final step, so this stays meaningful and
            deterministic for accessibility callers. */}
        {cascadeActiveStep && (
            <div
                className="slot-cascade-mult"
                key={`cas-mult-${cascadeActiveStep.index}`}
                role="status"
                aria-live="polite"
                aria-label={`Tumble step ${cascadeActiveStep.index + 1} of ${cascadeLadderSteps.length}, multiplier ${cascadeActiveStep.multiplier} times`}
            >
                <span>Raw tumble subtotal</span>
                <strong>×{cascadeActiveStep.multiplier}</strong>
                <em>{cascadeLivePayout.toFixed(2)}× raw · not GC</em>
                <small>Feature multipliers, payout scaling, caps and rounding determine the total paid return.</small>
            </div>
        )}
        {/* Side ladder of every step's multiplier — fires while the
            timeline is replaying so the player sees the chain climb.
            Mirrors the same data as the slot-pill-cascade but per-step. */}
        {cascadeLadderSteps.length > 1 && (
            <div className="slot-cascade-ladder" aria-hidden>
                {cascadeLadderSteps.map(step => (
                    <span
                        key={`ladder-${step.index}`}
                        className={`slot-cascade-ladder-step ${step.index === cascadeStepIndex ? 'is-active' : ''} ${step.index < cascadeStepIndex ? 'is-done' : ''} ${step.isFinal ? 'is-final' : ''}`}
                    >
                        ×{step.multiplier}
                    </span>
                ))}
            </div>
        )}
        </>
    )
}
