import { Pause } from 'lucide-react'
import WinPathOverlay from '../primitives/WinPathOverlay'
import { getColumnRows } from './slotFactory'
import SlotSymbol from './SlotSymbol'

const REEL_FREEZE_DESCRIPTION = 'Animation only · symbols still change'

/** @typedef {import('./slotReelPresentation').SlotCellPosition} SlotCellPosition */
/** @typedef {import('./slotReelPresentation').SlotReelSymbol} SlotReelSymbol */
/** @typedef {{ index: number, value: number }} IndexedMultiplier */
/** @typedef {{ wins?: import('react').ComponentProps<typeof WinPathOverlay>['wins'], cascadeSteps?: number, moneyValues?: IndexedMultiplier[], orbValues?: IndexedMultiplier[] }} ReelResult */

/**
 * Render the board from engine indexes, with fixed-grid rows or individually focusable Megaways columns.
 * The host owns the frame ref and the current motion state; this renderer adds no effects.
 * @param {{
 *     config: import('./slotFeaturePresentation').SlotTemplate,
 *     stageFullscreen: boolean, reelFrameRef: import('react').RefObject<HTMLDivElement>,
 *     running: boolean, stoppedCols: number, anticipating: boolean, anticipationScatters: { have: number, need: number },
 *     lockedCols: ReadonlySet<number>, toggleColLock: (column: number) => void, wildColumns: ReadonlySet<number>,
 *     displayGrid: SlotReelSymbol[], cellPositions: SlotCellPosition[], lastResult: ReelResult | null,
 *     winningCells: number[], cascadePopCells: number[], stickyWilds: number[], cascadeStepIndex: number,
 *     cascadeTraceCells: ReturnType<typeof import('./slotsMotion').buildCascadeTraceCells>,
 *     retriggerFlyers: ReturnType<typeof import('./slotsMotion').buildRetriggerFlyers>,
 *     retriggerPop: { trigger: number, amount: number } | null,
 *     showPaylines: boolean, paylinesInfo: ReturnType<typeof import('./slotPaylines').describePaylines>,
 * }} props
 */
export function renderSlotReels({
    config, stageFullscreen, reelFrameRef, running, stoppedCols, anticipating, anticipationScatters,
    lockedCols, toggleColLock, wildColumns, displayGrid, cellPositions, lastResult, winningCells,
    cascadePopCells, stickyWilds, cascadeStepIndex, cascadeTraceCells, retriggerFlyers, retriggerPop,
    showPaylines, paylinesInfo,
}) {
    return (
        <div
            className="slot-reel-wrap"
            tabIndex={stageFullscreen ? 0 : undefined}
            role={stageFullscreen ? 'region' : undefined}
            aria-label={stageFullscreen ? 'Scrollable reel board' : undefined}
        >
            <div
                className="slot-reel-frame-v2"
                ref={reelFrameRef}
                role="group"
                aria-label={`Slot reels, ${config.layout.cols} by ${config.layout.rows}`}
                aria-busy={running ? 'true' : undefined}
            >
                {/* Manual pauses stop reel animation, not the resolved outcome. */}
                <div className="slot-col-locks" role="group" aria-label="Freeze columns">
                    <span className="slot-col-lock-note">{REEL_FREEZE_DESCRIPTION}</span>
                    {Array.from({ length: config.layout.cols }, (_, col) => {
                        const frozen = lockedCols.has(col)
                        const label = `${frozen ? 'Unfreeze' : 'Freeze'} column ${col + 1} reel animation`
                        return (
                            <button
                                key={col}
                                type="button"
                                className={`slot-col-lock ${frozen ? 'is-locked' : ''}`}
                                onClick={() => toggleColLock(col)}
                                disabled={running}
                                aria-label={label}
                                aria-description={REEL_FREEZE_DESCRIPTION}
                                title={label}
                                aria-pressed={frozen}
                            >
                                <Pause size={10} aria-hidden="true" /> {col + 1}
                            </button>
                        )
                    })}
                </div>
                {config.layout.evaluation === 'megaways' ? (
                    <div className="slot-megaways-grid" style={{ gridTemplateColumns: `repeat(${config.layout.cols}, minmax(0, 1fr))` }}>
                        {Array.from({ length: config.layout.cols }).map((_, col) => {
                            const colRows = getColumnRows(config, col)
                            const cellsInCol = []
                            let cursor = 0
                            for (let c = 0; c < col; c += 1) cursor += getColumnRows(config, c)
                            for (let r = 0; r < colRows; r += 1) cellsInCol.push({ index: cursor + r })
                            return (
                                <button
                                    key={`col-${col}`}
                                    type="button"
                                    className={`slot-megaways-col ${anticipating && col >= config.layout.cols - 2 ? 'anticipating' : ''} ${!running && wildColumns.has(col) ? 'wild-column' : ''} ${lockedCols.has(col) ? 'is-locked' : ''}`}
                                    onClick={() => toggleColLock(col)}
                                    disabled={running}
                                    aria-label={`${lockedCols.has(col) ? 'Unfreeze' : 'Freeze'} column ${col + 1} reel animation`}
                                    aria-description={REEL_FREEZE_DESCRIPTION}
                                    aria-pressed={lockedCols.has(col)}
                                >
                                    {cellsInCol.map(({ index }) => {
                                        const item = displayGrid[index] || config.symbols?.[0]
                                        const spinning = running && col >= stoppedCols && !lockedCols.has(col)
                                        const winning = winningCells.includes(index)
                                        const popping = cascadePopCells.includes(index)
                                        const moneyValue = lastResult?.moneyValues?.find(m => m.index === index)?.value
                                        const orbValue = lastResult?.orbValues?.find(o => o.index === index)?.value
                                        return (
                                            <span
                                                key={`mw-${index}`}
                                                data-slot-cell-index={index}
                                                className={`slot-cell type-${item?.type || 'pay'} symbol-${item?.id || 'na'} ${spinning ? 'spinning' : ''} ${winning ? 'winning' : ''} ${popping ? 'cascade-pop' : ''} ${orbValue ? 'orb-active' : ''}`}
                                            >
                                                <SlotSymbol symbol={item} />
                                                <em data-slot-symbol-label={item?.id}>{item?.label}</em>
                                                {moneyValue ? <i className="money-chip" aria-label={`Raw prize multiplier ${moneyValue}`}>{moneyValue.toFixed(2)}× raw</i> : null}
                                                {orbValue ? <i className="orb-chip" aria-hidden>×{orbValue}</i> : null}
                                            </span>
                                        )
                                    })}
                                </button>
                            )
                        })}
                    </div>
                ) : (
                    <div
                        className="slot-reel-grid"
                        style={{
                            gridTemplateColumns: `repeat(${config.layout.cols}, minmax(0, 1fr))`,
                            gridTemplateRows: `repeat(${config.layout.rows}, minmax(0, 1fr))`,
                        }}
                    >
                        {cellPositions.map(({ col }, index) => {
                            const item = displayGrid[index] || config.symbols?.[0]
                            if (!item) return null
                            const spinning = running && col >= stoppedCols && !lockedCols.has(col)
                            const winning = winningCells.includes(index)
                            const popping = cascadePopCells.includes(index)
                            const inAnticipationCol = anticipating && col >= config.layout.cols - 2 && spinning
                            const moneyValue = lastResult?.moneyValues?.find(m => m.index === index)?.value
                            const orbValue = lastResult?.orbValues?.find(o => o.index === index)?.value
                            const isSticky = stickyWilds.includes(index)
                            return (
                                <div
                                    key={index}
                                    data-slot-cell-index={index}
                                    className={`slot-cell type-${item.type || 'pay'} symbol-${item.id} ${spinning ? 'spinning' : ''} ${winning ? 'winning' : ''} ${popping ? 'cascade-pop' : ''} ${orbValue ? 'orb-active' : ''} ${inAnticipationCol ? 'anticipating' : ''} ${isSticky ? 'sticky' : ''} ${!spinning && wildColumns.has(col) ? 'wild-column' : ''} ${lockedCols.has(col) ? 'is-locked-cell' : ''}`}
                                    style={{ animationDelay: `${col * 45}ms` }}
                                >
                                    <SlotSymbol symbol={item} />
                                    <em data-slot-symbol-label={item.id}>{item.label}</em>
                                    {moneyValue ? <i className="money-chip" aria-label={`Raw prize multiplier ${moneyValue}`}>{moneyValue.toFixed(2)}× raw</i> : null}
                                    {orbValue ? <i className="orb-chip" aria-hidden>×{orbValue}</i> : null}
                                    {isSticky && <span className="slot-cell-sticky-badge" aria-hidden>★</span>}
                                </div>
                            )
                        })}
                    </div>
                )}
                {cascadeTraceCells.length > 0 && (
                    <div className="slot-cascade-trace-layer" aria-hidden>
                        {cascadeTraceCells.map(cell => (
                            <span
                                key={cell.id}
                                className="slot-cascade-trace-dot"
                                style={{
                                    '--trace-x': `${cell.x}%`,
                                    '--trace-y': `${cell.y}%`,
                                    '--trace-delay': `${cell.delayMs}ms`,
                                }}
                            />
                        ))}
                    </div>
                )}
                {retriggerFlyers.length > 0 && (
                    <div className="slot-retrigger-flyers" aria-hidden>
                        {retriggerFlyers.map(flyer => (
                            <span
                                key={flyer.id}
                                className="slot-retrigger-flyer"
                                style={{
                                    '--from-x': `${flyer.fromX}%`,
                                    '--from-y': `${flyer.fromY}%`,
                                    '--to-x': `${flyer.toX}%`,
                                    '--to-y': `${flyer.toY}%`,
                                    '--fly-delay': `${flyer.delayMs}ms`,
                                }}
                            >
                                +{flyer.amount}
                            </span>
                        ))}
                    </div>
                )}
                {retriggerPop && (
                    <div className="slot-retrigger-pop" key={`rp-${retriggerPop.trigger}`} role="status" aria-label={`Retrigger plus ${retriggerPop.amount} free spins`}>
                        <span>Retrigger</span>
                        <strong>+{retriggerPop.amount}</strong>
                        <em>Free spins</em>
                    </div>
                )}
                {!running && cascadeStepIndex < 0 && lastResult?.wins?.length > 0 && !(lastResult.cascadeSteps > 0) && (
                    <WinPathOverlay
                        wins={lastResult.wins}
                        cellPositions={cellPositions}
                        layout={config.layout}
                        gridRef={reelFrameRef}
                        accent={config.accent}
                    />
                )}
                {showPaylines && !running && (
                    <div className="slot-howpay-overlay" aria-live="polite">
                        {paylinesInfo.groups.length > 0 && (
                            <div className="slot-howpay-lines">
                                {paylinesInfo.groups.map((group, gi) => (
                                    <span
                                        key={gi}
                                        className="slot-howpay-line"
                                        style={{ '--line-top': `${((gi + 0.5) / paylinesInfo.groups.length) * 100}%` }}
                                    />
                                ))}
                            </div>
                        )}
                        <p className="slot-howpay-explain">{paylinesInfo.explain}</p>
                    </div>
                )}
                {anticipating && running && (
                    <div className="slot-anticipation-callout" aria-live="polite">
                        <span>Scatter watch</span>
                        {anticipationScatters.need > 0 ? (
                            <strong>
                                {anticipationScatters.have}/{anticipationScatters.need}
                                {' · '}
                                {Math.max(1, anticipationScatters.need - anticipationScatters.have)} to go
                            </strong>
                        ) : (
                            <strong>reels slowing</strong>
                        )}
                    </div>
                )}
            </div>
        </div>
    )
}
