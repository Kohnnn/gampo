import { Play, RotateCcw, Square, X } from 'lucide-react'

const AUTOPLAY_COUNTS = [10, 25, 50, 100]

/**
 * @param {{
 *     dialogRef: import('react').Ref<HTMLDialogElement>, closeAutoplay: () => void,
 *     autoplayCount: number, setAutoplayCount: (count: number) => void,
 *     autoplayInfinite: boolean, setAutoplayInfinite: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *     advancedStops: import('./slotAutoplayPresentation').AutoplayStops,
 *     setAdvancedStops: import('react').Dispatch<import('react').SetStateAction<import('./slotAutoplayPresentation').AutoplayStops>>,
 *     activeStopChips: string[], autoplayActive: boolean, startAutoplay: () => void, stopAutoplayManually: () => void,
 * }} props
 */
export function renderSlotAutoplayDialog({
    dialogRef, closeAutoplay, autoplayCount, setAutoplayCount, autoplayInfinite, setAutoplayInfinite,
    advancedStops, setAdvancedStops, activeStopChips, autoplayActive, startAutoplay, stopAutoplayManually,
}) {
    return (
        <dialog
            ref={dialogRef}
            className="slot-autoplay-modal"
            aria-label="Autoplay configuration"
            onCancel={event => { event.preventDefault(); event.stopPropagation(); closeAutoplay() }}
            onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}
        >
            <div className="slot-autoplay-drawer">
                <header>
                    <strong>Autoplay</strong>
                    <button type="button" onClick={closeAutoplay} aria-label="Close"><X size={16} /></button>
                </header>
                <p className="slot-auto-banner">Practice credits only. No real money.</p>
                <p className="slot-panel-note">Counts completed rounds, including free spins. Busy attempts do not count; unused free spins remain available after the selected count.</p>
                <div className="slot-auto-counts">
                    {AUTOPLAY_COUNTS.map(count => (
                        <button
                            key={count}
                            type="button"
                            className={!autoplayInfinite && autoplayCount === count ? 'active' : ''}
                            onClick={() => { setAutoplayCount(count); setAutoplayInfinite(false) }}
                        >
                            {count}
                        </button>
                    ))}
                    <button
                        type="button"
                        className={autoplayInfinite ? 'active' : ''}
                        onClick={() => setAutoplayInfinite(value => !value)}
                    >∞</button>
                </div>
                <details className="slot-auto-advanced">
                    <summary>Advanced stop conditions</summary>
                    <label>
                        <input
                            type="checkbox"
                            checked={advancedStops.stopOnFeature}
                            onChange={e => setAdvancedStops(s => ({ ...s, stopOnFeature: e.target.checked }))}
                        />
                        Stop on feature trigger
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={advancedStops.stopOnBigWin}
                            onChange={e => setAdvancedStops(s => ({ ...s, stopOnBigWin: e.target.checked }))}
                        />
                        Stop on win &ge;
                        <input
                            type="number"
                            min="1"
                            step="1"
                            value={advancedStops.bigWinThreshold}
                            onChange={e => setAdvancedStops(s => ({ ...s, bigWinThreshold: Number(e.target.value) || 1 }))}
                        />×
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={advancedStops.stopOnLoss}
                            onChange={e => setAdvancedStops(s => ({ ...s, stopOnLoss: e.target.checked }))}
                        />
                        Stop if balance drops by
                        <input
                            type="number"
                            min="1"
                            max="99"
                            step="1"
                            value={advancedStops.lossPercent}
                            onChange={e => setAdvancedStops(s => ({ ...s, lossPercent: Number(e.target.value) || 1 }))}
                        />%
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={advancedStops.stopOnGain}
                            onChange={e => setAdvancedStops(s => ({ ...s, stopOnGain: e.target.checked }))}
                        />
                        Stop if balance grows by
                        <input
                            type="number"
                            min="1"
                            max="500"
                            step="1"
                            value={advancedStops.gainPercent}
                            onChange={e => setAdvancedStops(s => ({ ...s, gainPercent: Number(e.target.value) || 1 }))}
                        />%
                    </label>
                    <div className="slot-auto-section">Absolute limits</div>
                    <label>
                        <input
                            type="checkbox"
                            checked={advancedStops.stopOnLossAbs}
                            onChange={e => setAdvancedStops(s => ({ ...s, stopOnLossAbs: e.target.checked }))}
                        />
                        Stop after losing
                        <input
                            type="number"
                            min="1"
                            step="1"
                            value={advancedStops.lossAbs}
                            onChange={e => setAdvancedStops(s => ({ ...s, lossAbs: Math.max(0, Number(e.target.value) || 0) }))}
                        />
                        credits
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={advancedStops.stopOnGainAbs}
                            onChange={e => setAdvancedStops(s => ({ ...s, stopOnGainAbs: e.target.checked }))}
                        />
                        Stop after winning
                        <input
                            type="number"
                            min="1"
                            step="1"
                            value={advancedStops.gainAbs}
                            onChange={e => setAdvancedStops(s => ({ ...s, gainAbs: Math.max(0, Number(e.target.value) || 0) }))}
                        />
                        credits
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={advancedStops.stopOnSingleWin}
                            onChange={e => setAdvancedStops(s => ({ ...s, stopOnSingleWin: e.target.checked }))}
                        />
                        Stop on a single win over
                        <input
                            type="number"
                            min="1"
                            step="1"
                            value={advancedStops.singleWinAbs}
                            onChange={e => setAdvancedStops(s => ({ ...s, singleWinAbs: Math.max(0, Number(e.target.value) || 0) }))}
                        />
                        credits
                    </label>
                </details>
                {activeStopChips.length > 0 && (
                    <div className="slot-auto-stopsummary" aria-label="Active stop conditions">
                        <span>Stops:</span>
                        {activeStopChips.map(chip => <em key={chip}>{chip}</em>)}
                    </div>
                )}
                <div className="slot-auto-actions">
                    <button type="button" className="slot-auto-start" onClick={startAutoplay} disabled={autoplayActive}>
                        <Play size={14} /> Start
                    </button>
                    <button type="button" className="slot-auto-stop" onClick={stopAutoplayManually} disabled={!autoplayActive}>
                        <Square size={14} /> Stop
                    </button>
                </div>
            </div>
        </dialog>
    )
}

/**
 * @param {{ autoplayRemaining: number, activeStopChips: string[], stopAutoplayManually: () => void }} props
 */
export function renderSlotAutoplayPill({ autoplayRemaining, activeStopChips, stopAutoplayManually }) {
    return (
        <div className="slot-autoplay-pill">
            <RotateCcw size={14} />
            <strong>{autoplayRemaining === Infinity ? '∞' : autoplayRemaining}</strong>
            <span>autoplay</span>
            {activeStopChips.length > 0 && (
                <span className="slot-autoplay-stops" aria-label="Active stop conditions">
                    {activeStopChips.join(' · ')}
                </span>
            )}
            <button type="button" onClick={stopAutoplayManually} aria-label="Stop autoplay"><Square size={12} /></button>
        </div>
    )
}
