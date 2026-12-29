import SlotSymbol from './SlotSymbol'
import { buildSlotContractView } from './slotFeaturePresentation'
import { getPaylinePreview } from './slotPaylines'

/**
 * Shared education for the desktop panel and mobile paytable sheet.
 * @param {{
 *     config: import('./slotFeaturePresentation').SlotTemplate,
 *     paylineMode: string,
 *     rtpDisclosure: import('./slotFeaturePresentation').SlotRtpDisclosure,
 *     houseEdge: number,
 * }} props
 */
export default function FeatureContractBody({ config, paylineMode, rtpDisclosure, houseEdge }) {
    const { contract, fullPaytable, maxWin, steps } = buildSlotContractView(config, rtpDisclosure)
    const paylinePreview = getPaylinePreview(config)
    const previewIndexes = new Set(paylinePreview.groups.flat())
    const previewCells = []
    if (paylinePreview.mode === 'megaways') {
        let index = 0
        for (let col = 0; col < paylinePreview.columns; col += 1) {
            const columnRows = paylinePreview.columnRows[col] || paylinePreview.rows
            for (let row = 0; row < columnRows; row += 1) {
                previewCells.push({ index, col, row })
                index += 1
            }
        }
    } else {
        for (let row = 0; row < paylinePreview.rows; row += 1) {
            for (let col = 0; col < paylinePreview.columns; col += 1) {
                previewCells.push({ index: row * paylinePreview.columns + col, col, row })
            }
        }
    }
    const evaluation = config.layout?.evaluation || 'lines'
    const modeLabel = evaluation === 'megaways'
        ? 'Megaways ways'
        : evaluation === 'cluster'
            ? 'Cluster pays'
            : evaluation === 'ways'
                ? 'Ways to win'
                : evaluation === 'pay-anywhere'
                    ? 'Pay anywhere'
                    : 'Pay lines'
    return (
        <div className="slot-feature-contract">
            <div className="slot-contract-mode-hero" data-slot-pay-mode={evaluation}>
                <span className="slot-contract-mode-kicker">HOW THIS SLOT PAYS</span>
                <strong>{modeLabel}</strong>
                <small>{paylineMode}</small>
            </div>
            <p className="slot-panel-note">{contract?.summary || config.featureText}</p>
            <div className="slot-contract-block slot-howtoplay">
                <h4>How it plays</h4>
                <ol className="slot-howtoplay-steps">
                    {steps.map((step, i) => (
                        <li key={i}>{step}</li>
                    ))}
                </ol>
            </div>
            <div className="slot-contract-stats">
                <span><small>{rtpDisclosure.label}</small><strong>{(rtpDisclosure.rtp * 100).toFixed(2)}%</strong></span>
                <span><small>House edge</small><strong>{(houseEdge * 100).toFixed(2)}%</strong></span>
                <span><small>Volatility</small><strong>{config.volatility}</strong></span>
                <span><small>Grid</small><strong>{config.layout.cols}×{config.layout.rows}</strong></span>
                <span><small>Max win</small><strong>{maxWin}</strong></span>
            </div>
            <p className="slot-panel-note">{rtpDisclosure.note}</p>
            <div className="slot-tag-row">
                <span data-slot-feature-tag="pay-mode">{paylineMode}</span>
                <span data-slot-feature-tag="volatility">{config.volatility}</span>
                {config.features?.scatter && <span data-slot-feature-tag="scatter">Scatter</span>}
                {config.features?.coinMeter && <span data-slot-feature-tag="coin-meter">Coin collect</span>}
                {config.features?.cascade && <span data-slot-feature-tag="cascade">Cascade</span>}
                {config.features?.mysterySymbol && <span data-slot-feature-tag="mystery">Mystery</span>}
                {config.features?.persistentMultiplier && <span data-slot-feature-tag="persistent">Persistent ×</span>}
                {config.features?.holdAndRespin && <span data-slot-feature-tag="hold-respin">Hold &amp; respin</span>}
                {config.features?.holdAndSpin && <span data-slot-feature-tag="hold-spin">Hold &amp; spin</span>}
                {config.features?.duelReels && <span data-slot-feature-tag="duel">VS duel</span>}
                {config.features?.anteBet && <span data-slot-feature-tag="ante">Ante {config.features.anteBet.costMultiplier || 1.25}×</span>}
                {config.features?.bonusPicker && <span data-slot-feature-tag="bonus-picker">Bonus picker</span>}
                {config.features?.multiplierWheel && <span data-slot-feature-tag="wheel">Wheel</span>}
                {config.features?.stackedWildReel && <span data-slot-feature-tag="stacked-wilds">Stacked wilds</span>}
            </div>
            <div className="slot-contract-block slot-howpay-showcase">
                <div className="slot-howpay-showcase-head">
                    <div>
                        <span className="slot-howpay-kicker">HOW IT PAYS</span>
                        <h4>{paylinePreview.modeLabel}</h4>
                    </div>
                    <span className="slot-howpay-grid-meta">{paylinePreview.columns}×{paylinePreview.rows} grid</span>
                </div>
                <p className="slot-panel-note slot-howpay-showcase-explain">{paylinePreview.explain}</p>
                <div
                    className={`slot-howpay-visualizer mode-${paylinePreview.mode}`}
                    role="img"
                    aria-label={`${paylinePreview.modeLabel} geometry preview. Highlighted cells show an example ${paylinePreview.modeLabel.toLowerCase()} path.`}
                    data-slot-howpay-visualizer
                    data-slot-pay-mode={paylinePreview.mode}
                    style={{ '--slot-howpay-cols': paylinePreview.columns, '--slot-howpay-rows': paylinePreview.rows }}
                >
                    {previewCells.map(cell => (
                        <span
                            className={`slot-howpay-cell ${previewIndexes.has(cell.index) ? 'is-active' : ''}`}
                            key={cell.index}
                            data-slot-cell-index={cell.index}
                            data-slot-howpay-active={previewIndexes.has(cell.index) ? 'true' : 'false'}
                            style={{ '--slot-howpay-col': cell.col, '--slot-howpay-row': cell.row }}
                        >
                            <i aria-hidden="true" />
                        </span>
                    ))}
                </div>
                <div className="slot-howpay-legend" aria-label="How it pays legend">
                    <span><i className="is-active" aria-hidden="true" /> Example winning cells</span>
                    {paylinePreview.mode === 'megaways' && <span>Variable reel heights · {paylinePreview.columnRows.join(' · ')}</span>}
                    {paylinePreview.mode === 'lines' && <span>{paylinePreview.groups.length} full-row pay lines</span>}
                    {paylinePreview.mode === 'ways' && <span>Adjacent reels from the left</span>}
                    {(paylinePreview.mode === 'cluster' || paylinePreview.mode === 'pay-anywhere') && <span>Position-independent matches</span>}
                </div>
            </div>
            {fullPaytable.rows.length > 0 && (
                <div className="slot-contract-block">
                    <h4>Paytable</h4>
                    <div className="slot-paytable-ladder">
                        <div className="slot-paytable-head">
                            <span>Symbol</span>
                            {fullPaytable.rungs.map(c => <em key={c}>{c}{fullPaytable.mode === 'cluster' || fullPaytable.mode === 'pay-anywhere' ? '+' : '×'}</em>)}
                        </div>
                        {fullPaytable.rows.map(row => (
                            <div className="slot-paytable-row" key={row.id}>
                                <span className="slot-paytable-sym">
                                    <SlotSymbol symbol={config.symbols.find(symbol => symbol.id === row.id)} />
                                    <small>{row.label}</small>
                                </span>
                                {row.pays.map(p => <em key={p.count}>{p.multiplier}×</em>)}
                            </div>
                        ))}
                    </div>
                    {config.symbols.filter(symbol => symbol.tokenLabel && !fullPaytable.rows.some(row => row.id === symbol.id)).map(symbol => (
                        <div className="slot-paytable-sym" key={symbol.id}>
                            <SlotSymbol symbol={symbol} />
                            <small>{symbol.label} · collection symbol</small>
                        </div>
                    ))}
                    <div className="slot-paytable-special">
                        {fullPaytable.wild && <span><strong>Wild</strong> substitutes for pay symbols</span>}
                        {fullPaytable.scatter && (
                            <span><strong>Scatter</strong> {fullPaytable.scatter.trigger}+ triggers{fullPaytable.scatter.awardFreeSpins ? ` ${fullPaytable.scatter.awardFreeSpins} free spins` : ' the feature'}</span>
                        )}
                        {fullPaytable.bonusPicker?.choices?.length > 0 && (
                            <span>
                                <strong>Bonus volatility</strong>{' '}
                                {fullPaytable.bonusPicker.choices.map(choice => `${choice.label}: ${choice.spins} spins · ${choice.wildMultiplier}× wild${choice.stickyWilds ? ` · ${choice.stickyWilds} sticky` : ''}`).join(' · ')}
                                {' · RTP parity preserved'}
                            </span>
                        )}
                    </div>
                    <p className="slot-paytable-note">
                        {fullPaytable.mode === 'megaways'
                            ? 'Megaways values use the full-column ways product. A landed win uses the exact matching-cell product before feature scaling, caps and credit rounding.'
                            : 'Values are bet multipliers before feature scaling, max-win caps and credit rounding.'}
                    </p>
                </div>
            )}
            {contract?.mechanics && (
                <div className="slot-contract-block">
                    <h4>Mechanics</h4>
                    <ul>
                        {contract.mechanics.map((m, i) => (
                            <li key={i}>
                                <strong>{m.name}.</strong> <span>{m.detail}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {contract?.bonusEntry && (
                <div className="slot-contract-block">
                    <h4>Bonus entry</h4>
                    <p>{contract.bonusEntry}</p>
                    {contract.bonusFlow?.length > 0 && (
                        <ul className="slot-contract-flow">
                            {contract.bonusFlow.map((b, i) => <li key={i}>{b}</li>)}
                        </ul>
                    )}
                </div>
            )}
            {contract?.volatility && (
                <p className="slot-contract-note"><strong>Math:</strong> {contract.volatility}</p>
            )}
            {contract?.buyBonus && (
                <p className="slot-contract-note"><strong>Bonus buy:</strong> {contract.buyBonus}</p>
            )}
        </div>
    )
}
