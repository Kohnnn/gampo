import { Info, Play, RotateCcw, Square, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { formatCredits } from '../../../utils/simulationMath'

/** @typedef {'normal' | 'turbo' | 'instant'} SlotSpinMode */
/** @typedef {import('react').MouseEventHandler<HTMLButtonElement>} SlotButtonHandler */
/** @typedef {(value: number | string) => void} SlotBetChange */

// Spin resolve speed cycle: Normal (full animation) → Turbo (sped-up reels) →
// Instant (no reel animation, immediate result).
/** @type {readonly SlotSpinMode[]} */
const SPIN_MODE_ORDER = ['normal', 'turbo', 'instant']
const SPIN_MODE_LABELS = { normal: 'Normal', turbo: 'Turbo', instant: 'Instant' }

// Segmented spin-speed control: Normal / Turbo / Instant shown as three labeled
// options with an active state, so the current mode AND the alternatives are
// visible at a glance (replaces the old single cycling button). Renders on both
// desktop (panel + in-stage quick controls) and the mobile options sheet. Keeps
// `data-slot-spin-mode` on the wrapper for any external probes.
/**
 * @param {{ value: SlotSpinMode, onChange: (mode: SlotSpinMode) => void, disabled?: boolean, className?: string }} props
 */
export function SpinModeControl({ value, onChange, disabled = false, className = '' }) {
    return (
        <div
            className={`slot-spin-mode-seg ${className}`.trim()}
            role="group"
            aria-label="Spin speed"
            data-slot-spin-mode={value}
        >
            {SPIN_MODE_ORDER.map(mode => (
                <button
                    key={mode}
                    type="button"
                    className={value === mode ? 'active' : ''}
                    onClick={() => onChange(mode)}
                    disabled={disabled}
                    aria-pressed={value === mode}
                    aria-label={`${SPIN_MODE_LABELS[mode]} spin speed${mode === 'turbo' ? ', faster reel cadence' : mode === 'instant' ? ', settle immediately' : ', full reel animation'}`}
                    data-slot-spin-mode-option={mode}
                >
                    {SPIN_MODE_LABELS[mode]}
                </button>
            ))}
        </div>
    )
}

/**
 * @param {{
 *     canUseFreeSpin: boolean, buying: boolean, effectiveStake: number, lastReturn: number,
 *     betAmount: number, setBet: SlotBetChange, running: boolean, autoplayActive: boolean,
 *     onSpin: () => void, spinMode: SlotSpinMode, setSpinMode: (mode: SlotSpinMode) => void,
 *     toggleAutoplay: SlotButtonHandler, anteBet?: boolean, anteEnabled?: boolean, onToggleAnte?: () => void,
 * }} props
 */
export function SlotStageControls({ canUseFreeSpin, buying, effectiveStake, lastReturn, betAmount, setBet, running, autoplayActive, onSpin, spinMode, setSpinMode, toggleAutoplay, anteBet = false, anteEnabled = false, onToggleAnte }) {
    return (
        <div className="slot-controls-v2" data-slot-controls data-spin-state={running ? 'spinning' : 'ready'}>
            <div className="slot-control-readout">
                <small>{canUseFreeSpin ? 'Free' : buying ? 'Feature cost' : 'Bet'}</small>
                <strong>{formatCredits(effectiveStake)}</strong>
            </div>
            <div className="slot-control-bet-stepper">
                <button type="button" onClick={() => setBet(betAmount / 2)} disabled={running || autoplayActive} aria-label="Halve bet">½</button>
                <button type="button" onClick={() => setBet(betAmount * 2)} disabled={running || autoplayActive} aria-label="Double bet">2×</button>
            </div>
            {anteBet && (
                <button
                    type="button"
                    className={`slot-control-ante ${anteEnabled ? 'active' : ''}`}
                    onClick={onToggleAnte}
                    disabled={running || autoplayActive || canUseFreeSpin}
                    aria-pressed={anteEnabled}
                    title="Ante bet costs 1.25× the base bet"
                >Ante 1.25×</button>
            )}
            <button
                type="button"
                className={`slot-control-spin ${running ? 'slam' : ''}`}
                onClick={onSpin}
                disabled={autoplayActive}
                aria-label={running ? 'Skip animation' : 'Spin'}
                aria-keyshortcuts="Space"
                data-spin-state={running ? 'spinning' : 'ready'}
                data-slot-action="spin"
                data-ux-primary-action
            >
                <span className="slot-control-spin-inner">
                    {running ? <Square size={24} /> : <Play size={28} />}
                </span>
            </button>
            <div className="slot-control-quick">
                <SpinModeControl
                    value={spinMode}
                    onChange={setSpinMode}
                    disabled={running}
                    className="in-stage"
                />
                <button
                    type="button"
                    onClick={toggleAutoplay}
                    className={autoplayActive ? 'active' : ''}
                    disabled={running || autoplayActive}
                    aria-label="Autoplay"
                ><RotateCcw size={16} /></button>
            </div>
            <div className="slot-control-readout right">
                <small>Win</small>
                <strong>{formatCredits(lastReturn)}</strong>
            </div>
        </div>
    )
}

/**
 * @param {{
 *     accent: string, dockPortal: HTMLElement | null, canUseFreeSpin: boolean, effectiveStake: number,
 *     lastReturn: number, slotSpinLabel: string, running: boolean, autoplayActive: boolean,
 *     showAutoplayDrawer: boolean, onEditBet: () => void, onShowInfo: () => void,
 *     toggleAutoplay: SlotButtonHandler, onSpin: () => void,
 * }} props
 */
export function renderSlotMobileDock({ accent, dockPortal, canUseFreeSpin, effectiveStake, lastReturn, slotSpinLabel, running, autoplayActive, showAutoplayDrawer, onEditBet, onShowInfo, toggleAutoplay, onSpin }) {
    const dock = (
        <div
            className="slot-mobile-dock"
            style={{ '--slot-accent': accent }}
            data-slot-mobile-dock
            data-mobile-critical-surface
            data-ux-surface="dock"
        >
            <button
                type="button"
                className="slot-mobile-readout slot-mobile-bet"
                onClick={onEditBet}
                disabled={running || autoplayActive || canUseFreeSpin}
                aria-label="Edit bet"
                aria-haspopup="dialog"
            >
                <span>{canUseFreeSpin ? 'Free' : 'Bet'}</span>
                <strong>{formatCredits(effectiveStake)}</strong>
            </button>
            <div className="slot-mobile-readout">
                <span>Win</span>
                <strong>{formatCredits(lastReturn)}</strong>
            </div>
            <button
                type="button"
                className="slot-mobile-icon"
                onClick={onShowInfo}
                aria-label="View paytable and rules"
                aria-haspopup="dialog"
            >
                <Info size={16} />
                <span>Info</span>
            </button>
            <button
                type="button"
                className={autoplayActive || showAutoplayDrawer ? 'slot-mobile-icon active' : 'slot-mobile-icon'}
                onClick={toggleAutoplay}
                disabled={running || autoplayActive}
                aria-label="Autoplay"
            >
                <RotateCcw size={16} />
                <span>Auto</span>
            </button>
            <button
                type="button"
                className="slot-mobile-spin"
                onClick={onSpin}
                disabled={autoplayActive}
                data-slot-action="spin"
                data-mobile-hit-target="primary"
                data-ux-primary-action
            >
                <Play size={18} />
                {running ? 'Skip' : slotSpinLabel}
            </button>
        </div>
    )
    return dockPortal ? createPortal(dock, dockPortal) : dock
}

/**
 * @param {{
 *     betAmount: number, balance: number, running: boolean, autoplayActive: boolean,
 *     setBet: SlotBetChange, spinMode: SlotSpinMode, setSpinMode: (mode: SlotSpinMode) => void,
 *     onClose: () => void, onViewRules: () => void,
 * }} props
 */
export function SlotMobileBetSheet({ betAmount, balance, running, autoplayActive, setBet, spinMode, setSpinMode, onClose, onViewRules }) {
    return (
        <div
            className="slot-mobile-bet-sheet-backdrop"
            onClick={onClose}
            role="dialog"
            aria-label="Adjust bet"
        >
            <div className="slot-mobile-bet-sheet" onClick={e => e.stopPropagation()}>
                <header>
                    <strong>Bet amount</strong>
                    <button type="button" onClick={onClose} aria-label="Close"><X size={16} /></button>
                </header>
                <div className="slot-mobile-bet-value">{formatCredits(betAmount)}</div>
                <div className="slot-mobile-bet-steppers">
                    <button type="button" className="stepper-minus" onClick={() => setBet(betAmount / 2)} disabled={running || autoplayActive} aria-label="Decrease bet">−</button>
                    <button type="button" onClick={() => setBet(0.1)} disabled={running || autoplayActive}>Min</button>
                    <button type="button" onClick={() => setBet(betAmount * 2)} disabled={running || autoplayActive}>2×</button>
                    <button type="button" className="stepper-plus" onClick={() => setBet(Math.min(10000, balance || 10000))} disabled={running || autoplayActive} aria-label="Max bet">+</button>
                </div>
                <input
                    type="number"
                    className="slot-mobile-bet-input"
                    min="0.1"
                    max="10000"
                    step="0.5"
                    value={betAmount}
                    onChange={e => setBet(e.target.value)}
                    disabled={running || autoplayActive}
                    aria-label="Bet amount"
                />
                <div className="slot-mobile-bet-speed">
                    <span className="slot-mobile-bet-speed-label">Spin speed</span>
                    <SpinModeControl
                        value={spinMode}
                        onChange={setSpinMode}
                        disabled={running}
                    />
                </div>
                <button
                    type="button"
                    className="slot-mobile-bet-info"
                    onClick={onViewRules}
                >
                    <Info size={14} /> View paytable &amp; rules
                </button>
            </div>
        </div>
    )
}

/**
 * @param {{
 *     title: string, accent: string, sheetRef: import('react').Ref<HTMLDivElement>,
 *     onClose: () => void, children: import('react').ReactNode,
 * }} props
 */
export function SlotMobilePaytable({ title, accent, sheetRef, onClose, children }) {
    return (
        <div
            className="slot-mobile-info-backdrop"
            onClick={onClose}
        >
            <div
                className="slot-mobile-info-sheet"
                ref={sheetRef}
                onClick={e => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label={`${title} paytable and rules`}
                tabIndex={-1}
                style={{ '--slot-accent': accent }}
            >
                <header className="slot-mobile-info-head">
                    <strong>Paytable &amp; rules</strong>
                    <button type="button" onClick={onClose} aria-label="Close"><X size={16} /></button>
                </header>
                <div className="slot-mobile-info-body">
                    {children}
                </div>
            </div>
        </div>
    )
}
