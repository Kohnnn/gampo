import WinPathOverlay from '../primitives/WinPathOverlay'
import { getColumnRows } from './slotFactory'
import SlotSymbol from './SlotSymbol'
import { buildPaylineLaserPaths, buildReelColumnMotion } from './slotsMotion'

/** @typedef {import('./slotReelPresentation').SlotCellPosition} SlotCellPosition */
/** @typedef {import('./slotReelPresentation').SlotReelSymbol} SlotReelSymbol */
/** @typedef {{ index: number, value: number }} IndexedMultiplier */
/** @typedef {{ wins?: import('react').ComponentProps<typeof WinPathOverlay>['wins'], cascadeSteps?: number, moneyValues?: IndexedMultiplier[], orbValues?: IndexedMultiplier[] }} ReelResult */

function ReelSymbolStrip({ config, item, index, spinning = false, motion = null }) {
    // A settled cell owns one visible symbol.  During a spin we add a short
    // recyclable strip so the reel can scroll inside its own clipped window.
    // Keeping the idle path to one node avoids four stacked images being laid
    // out inside a tiny cell and makes image bounds deterministic for QA.
    const symbols = !spinning
        ? [item]
        : config.symbols?.length > 1
        ? [item, config.symbols[(index + 1) % config.symbols.length], config.symbols[(index + 2) % config.symbols.length], item]
        : [item, item, item, item]
    return (
        <span className={`slot-reel-symbol-strip ${spinning ? 'is-spinning' : 'is-settled'}`} data-reel-strip>
            <span className={`slot-reel-symbol-track ${spinning ? 'is-spinning' : 'is-settled'}`}>
                {symbols.map((symbol, stripIndex) => (
                    <span className="slot-reel-strip-symbol" key={`${symbol?.id || 'symbol'}-${stripIndex}`} aria-hidden={spinning && stripIndex !== 0}>
                        <SlotSymbol symbol={symbol} templateId={config.id} />
                    </span>
                ))}
            </span>
            {spinning && <span className="slot-reel-velocity-streak" aria-hidden="true" data-slot-velocity={motion?.velocity || 0} />}
        </span>
    )
}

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
 *     showPaylines: boolean, paylinesInfo: ReturnType<typeof import('./slotPaylines').describePaylines>, nearMiss?: object | null,
 * }} props
 */
export function renderSlotReels({
    config, cabinetAtmosphere = config?.cabinetAtmosphere, stageFullscreen, reelFrameRef, running, stoppedCols, anticipating, anticipationScatters,
    lockedCols, toggleColLock, wildColumns, displayGrid, cellPositions, lastResult, winningCells,
    cascadePopCells, stickyWilds, cascadeStepIndex, cascadeTraceCells, retriggerFlyers, retriggerPop,
    showPaylines, paylinesInfo, duelReels = [], nearMiss = null, spinMode = 'normal', reduceMotion = false,
}) {
    const laserWins = Array.isArray(lastResult?.winBreakdown) && lastResult.winBreakdown.length > 0
        ? lastResult.winBreakdown
        : (lastResult?.wins || [])
    const paylineLaserPaths = !running
        ? buildPaylineLaserPaths({ wins: laserWins, cellPositions, layout: config.layout })
        : []
    const duelRecords = Array.isArray(duelReels) ? duelReels : (duelReels ? [duelReels] : [])
    const duelColumns = new Set(duelRecords.map(item => Number(item.col)))
    const holdLockedEntries = Array.isArray(lastResult?.holdAndSpin?.locked)
        ? lastResult.holdAndSpin.locked
        : (Array.isArray(lastResult?.holdAndSpin?.lockedIndexes)
            ? lastResult.holdAndSpin.lockedIndexes.map(index => ({ index }))
            : [])
    const holdLockedByIndex = new Map(holdLockedEntries.map(item => [Number(item?.index), item]))
    const freshHoldIndexes = new Set((lastResult?.holdAndSpin?.frames?.at(-1)?.newLocks || []).map(item => Number(item?.index)))
    const megawaysRows = Array.isArray(config.layout?.columnRows) && config.layout.columnRows.length
        ? config.layout.columnRows
        : Array.from({ length: Number(config.layout?.cols) || 0 }, () => Number(config.layout?.rows) || 0)
    const maxWays = config.layout?.evaluation === 'megaways'
        ? megawaysRows.reduce((product, rows) => product * Math.max(1, Number(rows) || 1), 1)
        : 0
    const settledWays = (lastResult?.winBreakdown || [])
        .filter(win => win.kind === 'ways' || win.type === 'megaways')
        .reduce((total, win) => total + Math.max(0, Number(win.count || win.ways) || 0), 0)
    const waysCount = config.layout?.evaluation === 'megaways'
        ? (running ? maxWays : settledWays || maxWays)
        : 0
    return (
        <div
            className="slot-reel-wrap"
            tabIndex={stageFullscreen ? 0 : undefined}
            role={stageFullscreen ? 'region' : undefined}
            aria-label={stageFullscreen ? 'Scrollable reel board' : undefined}
        >
            {config.layout?.evaluation === 'megaways' && (
                <div className="slot-ways-odometer" role="status" aria-live="polite" aria-label={`${waysCount.toLocaleString()} active ways to win`} data-ways-count={waysCount}>
                    <span>WAYS TO WIN</span>
                    <strong>{waysCount.toLocaleString()}</strong>
                    <em>WAYS</em>
                </div>
            )}
            <div
                className={`slot-reel-frame-v2 slot-cabinet-luxury ${anticipating && running ? 'is-anticipating' : ''} ${anticipating && running && Number(anticipationScatters?.have) >= 3 ? 'is-anticipating-critical' : ''} ${paylineLaserPaths.length > 0 ? 'has-payline-lasers' : ''}`}
                ref={reelFrameRef}
                role="group"
                aria-label={`Slot reels, ${config.layout.cols} by ${config.layout.rows}`}
                aria-busy={running ? 'true' : undefined}
                data-slot-anticipation={anticipating && running ? 'active' : undefined}
                data-slot-anticipation-scatter-count={anticipating && running ? anticipationScatters?.have : undefined}
                data-slot-anticipation-scatter-needed={anticipating && running ? anticipationScatters?.need : undefined}
                data-slot-near-miss={nearMiss && !running ? 'true' : undefined}
                data-slot-cabinet="luxury"
                data-slot-reels={`${config.layout.cols}x${config.layout.rows}`}
                data-slot-atmosphere={cabinetAtmosphere?.name}
                style={{
                    '--slot-cabinet-surface': cabinetAtmosphere?.surface,
                    '--slot-cabinet-surface-deep': cabinetAtmosphere?.surfaceDeep,
                    '--slot-cabinet-rim': cabinetAtmosphere?.rim,
                    '--slot-cabinet-glow': cabinetAtmosphere?.glow,
                    '--slot-cabinet-highlight': cabinetAtmosphere?.highlight,
                    '--slot-cabinet-shadow': cabinetAtmosphere?.shadow,
                }}
            >
                {config.layout.evaluation === 'megaways' ? (
                    <div className="slot-megaways-grid" style={{
                        gridTemplateColumns: `repeat(${config.layout.cols}, minmax(0, 1fr))`,
                        '--slot-max-rows': Math.max(...(config.layout.columnRows || [config.layout.rows])),
                        '--slot-board-ratio': `${config.layout.cols} / ${Math.max(...(config.layout.columnRows || [config.layout.rows]))}`,
                        '--slot-board-ratio-value': config.layout.cols / Math.max(...(config.layout.columnRows || [config.layout.rows])),
                    }}>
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
                                    className={`slot-megaways-col ${anticipating && col >= config.layout.cols - 2 ? 'anticipating' : ''} ${!running && wildColumns.has(col) ? 'wild-column' : ''} ${duelColumns.has(col) ? 'duel-column' : ''} ${lockedCols.has(col) ? 'is-locked' : ''}`}
                                    data-anticipation={anticipating && running && col >= config.layout.cols - 2 && !lockedCols.has(col) ? 'true' : undefined}
                                    style={{ '--slot-col-rows': colRows }}
                                    onClick={() => toggleColLock(col)}
                                    disabled={running}
                                    aria-label={`${lockedCols.has(col) ? 'Unfreeze' : 'Freeze'} column ${col + 1} reel animation`}
                                    aria-pressed={lockedCols.has(col)}
                                >
                                    {cellsInCol.map(({ index }) => {
                                        const item = displayGrid[index] || config.symbols?.[0]
                                        const spinning = running && col >= stoppedCols && !lockedCols.has(col)
                                        const landing = running && col === stoppedCols - 1 && !lockedCols.has(col)
                                        const featureLanding = landing && (item?.type === 'scatter' || item?.type === 'wild' || item?.type === 'orb' || item?.type === 'coin' || item?.type === 'money')
                                        const winning = winningCells.includes(index)
                                        const popping = cascadePopCells.includes(index)
                                        const dropping = cascadeStepIndex >= 0 && !popping
                                        const moneyValue = lastResult?.moneyValues?.find(m => m.index === index)?.value
                                        const orbValue = lastResult?.orbValues?.find(o => o.index === index)?.value
                                        const motion = buildReelColumnMotion({
                                            col,
                                            mode: spinMode,
                                            reduceMotion,
                                            spinning,
                                            landing,
                                            anticipating: Boolean(anticipating && col >= config.layout.cols - 2),
                                            symbol: item,
                                        })
                                        return (
                                            <span
                                                key={`mw-${index}`}
                                                data-slot-cell-index={index}
                                                data-reel-column={col}
                                                data-reel-state={spinning ? 'spinning' : landing ? 'landing' : 'settled'}
                                    className={`slot-cell type-${item?.type || 'pay'} symbol-${item?.id || 'na'} ${spinning ? 'spinning' : ''} ${landing ? 'reel-landing' : ''} ${featureLanding ? 'feature-landing' : ''} ${winning ? 'winning' : ''} ${popping ? 'cascade-pop' : ''} ${dropping ? 'cascade-drop' : ''} ${orbValue ? 'orb-active' : ''} ${holdLockedByIndex.has(index) ? 'hold-locked' : ''} ${anticipating && col >= config.layout.cols - 2 ? 'anticipation-reel' : ''} ${duelColumns.has(col) ? 'duel-cell' : ''}`}
                                                data-anticipation={anticipating && running && col >= config.layout.cols - 2 && spinning ? 'true' : undefined}
                                                style={{ ...motion.cssVars, animationDelay: `${col * 45}ms` }}
                                            >
                                                <ReelSymbolStrip config={config} item={item} index={index} spinning={spinning} motion={motion} />
                                                <em data-slot-symbol-label={item?.id}>{item?.label}</em>
                                                {moneyValue ? <i className="money-chip" aria-label={`Raw prize multiplier ${moneyValue}`}>{moneyValue.toFixed(2)}× raw</i> : null}
                                                {orbValue ? <i className="orb-chip" aria-hidden>×{orbValue}</i> : null}
                                                {holdLockedByIndex.has(index) && <span className={`slot-coin-lock-frame ${holdLockedByIndex.get(index)?.kind || ''} ${freshHoldIndexes.has(index) ? 'new-fill' : ''}`} aria-label={`Locked coin ${Number(holdLockedByIndex.get(index)?.value || 0).toFixed(2)} times bet`}><b>{Number(holdLockedByIndex.get(index)?.value || 0).toFixed(2)}×</b></span>}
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
                            '--slot-board-ratio': `${config.layout.cols} / ${config.layout.rows}`,
                            '--slot-board-ratio-value': config.layout.cols / config.layout.rows,
                        }}
                    >
                        {cellPositions.map(({ col }, index) => {
                            const item = displayGrid[index] || config.symbols?.[0]
                            if (!item) return null
                            const spinning = running && col >= stoppedCols && !lockedCols.has(col)
                            const landing = running && col === stoppedCols - 1 && !lockedCols.has(col)
                            const featureLanding = landing && (item?.type === 'scatter' || item?.type === 'wild' || item?.type === 'orb' || item?.type === 'coin' || item?.type === 'money')
                            const winning = winningCells.includes(index)
                            const popping = cascadePopCells.includes(index)
                            const dropping = cascadeStepIndex >= 0 && !popping
                            const inAnticipationCol = anticipating && col >= config.layout.cols - 2 && spinning
                            const moneyValue = lastResult?.moneyValues?.find(m => m.index === index)?.value
                            const orbValue = lastResult?.orbValues?.find(o => o.index === index)?.value
                            const isSticky = stickyWilds.includes(index)
                            const motion = buildReelColumnMotion({
                                col,
                                mode: spinMode,
                                reduceMotion,
                                spinning,
                                landing,
                                anticipating: Boolean(anticipating && col >= config.layout.cols - 2),
                                symbol: item,
                            })
                            return (
                                <div
                                    key={index}
                                    data-slot-cell-index={index}
                                    data-reel-column={col}
                                    data-reel-state={spinning ? 'spinning' : landing ? 'landing' : 'settled'}
                                    className={`slot-cell type-${item.type || 'pay'} symbol-${item.id} ${spinning ? 'spinning' : ''} ${landing ? 'reel-landing' : ''} ${featureLanding ? 'feature-landing' : ''} ${winning ? 'winning' : ''} ${popping ? 'cascade-pop' : ''} ${dropping ? 'cascade-drop' : ''} ${orbValue ? 'orb-active' : ''} ${holdLockedByIndex.has(index) ? 'hold-locked' : ''} ${inAnticipationCol ? 'anticipating' : ''} ${anticipating && col >= config.layout.cols - 2 ? 'anticipation-reel' : ''} ${isSticky ? 'sticky' : ''} ${!spinning && wildColumns.has(col) ? 'wild-column' : ''} ${duelColumns.has(col) ? 'duel-cell' : ''} ${lockedCols.has(col) ? 'is-locked-cell' : ''}`}
                                    data-anticipation={anticipating && running && col >= config.layout.cols - 2 && spinning ? 'true' : undefined}
                                    style={{ ...motion.cssVars, animationDelay: `${col * 45}ms` }}
                                >
                                    <ReelSymbolStrip config={config} item={item} index={index} spinning={spinning} motion={motion} />
                                    <em data-slot-symbol-label={item.id}>{item.label}</em>
                                    {moneyValue ? <i className="money-chip" aria-label={`Raw prize multiplier ${moneyValue}`}>{moneyValue.toFixed(2)}× raw</i> : null}
                                    {orbValue ? <i className="orb-chip" aria-hidden>×{orbValue}</i> : null}
                                    {holdLockedByIndex.has(index) && <span className={`slot-coin-lock-frame ${holdLockedByIndex.get(index)?.kind || ''} ${freshHoldIndexes.has(index) ? 'new-fill' : ''}`} aria-label={`Locked coin ${Number(holdLockedByIndex.get(index)?.value || 0).toFixed(2)} times bet`}><b>{Number(holdLockedByIndex.get(index)?.value || 0).toFixed(2)}×</b></span>}
                                    {isSticky && <span className="slot-cell-sticky-badge" aria-hidden>★</span>}
                                </div>
                            )
                        })}
                    </div>
                )}
                <div className="slot-reel-divider-layer" aria-hidden="true">
                    {Array.from({ length: Math.max(0, Number(config.layout.cols) - 1) }, (_, index) => (
                        <span key={`divider-${index}`} className="slot-reel-divider" style={{ '--divider-index': index + 1, '--divider-count': config.layout.cols }} />
                    ))}
                </div>
                {paylineLaserPaths.length > 0 && (
                    <svg className="slot-payline-lasers" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                        <defs>
                            <filter id="slot-payline-laser-glow" x="-30%" y="-30%" width="160%" height="160%">
                                <feGaussianBlur stdDeviation="1.1" result="blur" />
                                <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                            </filter>
                        </defs>
                        {paylineLaserPaths.map(path => (
                            <g key={path.id} className="slot-payline-laser-beam" style={{ '--laser-delay': `${path.delayMs}ms`, '--laser-color': path.color }}>
                                <path
                                    d={path.d}
                                    pathLength="1"
                                    className="slot-payline-laser"
                                    filter="url(#slot-payline-laser-glow)"
                                />
                                {path.points?.map((point, pointIndex) => (
                                    <circle key={`${path.id}-node-${pointIndex}`} className="slot-payline-laser-node" cx={point.x} cy={point.y} r="1.15" />
                                ))}
                            </g>
                        ))}
                    </svg>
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
                {duelRecords.length > 0 && !running && (
                    <div className="slot-duel-clash-overlay" aria-hidden="true">
                        {duelRecords.map((duel, index) => {
                            const left = duel.leftMult ?? duel.leftMultiplier ?? 1
                            const right = duel.rightMult ?? duel.rightMultiplier ?? 1
                            const winner = duel.winnerMult ?? duel.winnerMultiplier ?? Math.max(left, right)
                            return (
                                <span className="slot-duel-clash slot-duel-multiplier-banner" key={`${duel.col ?? index}-${index}`} data-duel-column={duel.col ?? index} style={{ '--duel-column': Number(duel.col ?? index) }}>
                                    <b className="duel-side">{left}×</b><i className="slot-duel-vs-divider">VS</i><b className="duel-side">{right}×</b><em className="slot-duel-victory">{winner}× WINS</em>
                                </span>
                            )
                        })}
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
                    <div className="slot-anticipation-callout" aria-live="polite" data-slot-anticipation-banner>
                        <span>Scatter watch · bonus tension</span>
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
