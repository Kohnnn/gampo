import SlotSymbol from './SlotSymbol'
import { buildSlotContractView } from './slotFeaturePresentation'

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
                    </div>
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
