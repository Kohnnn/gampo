import { useMemo, useState } from 'react'
import { formatCredits } from '../../../utils/simulationMath'
import CaseArt from './CaseArt'
import { buildTradeUpOutcome, nextTradeUpRarity } from './caseOpening'

const CONTRACT_SIZE = 10

/**
 * A local, deterministic 10-skin contract. Inputs are archived before the
 * crafted drop is recorded so the inventory ledger remains auditable.
 */
export default function CaseTradeUpPanel({ drops = [], catalogItems = [], collection, onClose, onComplete }) {
    const [selectedIds, setSelectedIds] = useState([])
    const [error, setError] = useState('')
    const activeDrops = useMemo(() => drops.filter(drop => drop && !drop.archived), [drops])
    const selected = useMemo(
        () => activeDrops.filter(drop => selectedIds.includes(drop.dropId)),
        [activeDrops, selectedIds],
    )
    const selectedRarity = selected[0]?.rarity || ''
    const nextRarity = nextTradeUpRarity(selectedRarity)
    const canCraft = selected.length === CONTRACT_SIZE && Boolean(nextRarity)

    const toggleDrop = drop => {
        setError('')
        if (selectedIds.includes(drop.dropId)) {
            setSelectedIds(ids => ids.filter(id => id !== drop.dropId))
            return
        }
        if (selected.length >= CONTRACT_SIZE) return
        if (selected.length > 0 && drop.rarity !== selectedRarity) return
        setSelectedIds(ids => [...ids, drop.dropId])
    }

    const craft = () => {
        if (!canCraft) return
        const outcome = buildTradeUpOutcome(selected, catalogItems)
        if (!outcome) {
            setError('The catalog has no next-tier output for this rarity yet.')
            return
        }
        selected.forEach(drop => collection.archiveDrop(drop.dropId))
        collection.recordDrop(outcome, {
            caseId: 'trade-up-contract',
            caseName: '10-Skin Trade-Up Contract',
            openPriceGc: 0,
        })
        onComplete?.(outcome)
    }

    return (
        <div className="cases-trade-up-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
            <section className={`cases-trade-up-modal ${canCraft ? 'is-contract-ready' : ''}`} role="dialog" aria-modal="true" aria-labelledby="cases-trade-up-title">
                <header className="cases-trade-up-head">
                    <div>
                        <span>Inventory workshop</span>
                        <h2 id="cases-trade-up-title">10-Skin Trade-Up Contract</h2>
                        <p>Select ten active skins with the same rarity to craft one deterministic next-tier drop.</p>
                    </div>
                    <button type="button" className="cases-trade-up-close" onClick={onClose} aria-label="Close trade-up contract">×</button>
                </header>
                <div className="cases-trade-up-summary">
                    <span><small>Selected</small><strong>{selected.length}/{CONTRACT_SIZE}</strong></span>
                    <span><small>Input rarity</small><strong>{selectedRarity || '—'}</strong></span>
                    <span><small>Output tier</small><strong>{nextRarity || '—'}</strong></span>
                </div>
                <div className="cases-trade-up-workbench" aria-label="Trade-up contract slots">
                    <div className="cases-trade-up-workbench-head">
                        <span>Contract workbench</span>
                        <small>{canCraft ? 'Forge ready' : 'Fill ten matching skins'}</small>
                    </div>
                    <div className="cases-trade-up-slots">
                        {Array.from({ length: CONTRACT_SIZE }, (_, index) => {
                            const drop = selected[index]
                            return (
                                <div key={`slot-${index}`} className={`cases-trade-up-slot ${drop ? 'filled' : ''}`} data-slot-index={index}>
                                    {drop ? (
                                        <CaseArt src={drop.image} alt={drop.name} kind={drop.name} rarity={drop.rarity} loading="eager" />
                                    ) : <span>{index + 1}</span>}
                                </div>
                            )
                        })}
                    </div>
                </div>
                {activeDrops.length === 0 ? (
                    <p className="cases-empty">Open cases to add skins to the contract.</p>
                ) : (
                    <div className="cases-trade-up-grid">
                        {activeDrops.map(drop => {
                            const isSelected = selectedIds.includes(drop.dropId)
                            const blocked = selected.length > 0 && drop.rarity !== selectedRarity && !isSelected
                            return (
                                <button
                                    key={drop.dropId}
                                    type="button"
                                    className={`cases-trade-up-skin ${isSelected ? 'selected' : ''}`}
                                    disabled={blocked}
                                    onClick={() => toggleDrop(drop)}
                                    aria-pressed={isSelected}
                                    title={`${drop.name} · ${drop.rarity || 'Unknown'} · ${drop.wearShort || ''}`}
                                >
                                    <CaseArt src={drop.image} alt={drop.name} kind={drop.name} rarity={drop.rarity} loading="eager" />
                                    <strong>{drop.statTrak ? 'StatTrak™ ' : ''}{drop.name}</strong>
                                    <span>{drop.rarity || 'Unknown'} · {drop.wearShort || '—'} · {drop.float?.toFixed(3) ?? '—'}</span>
                                    <em>{formatCredits(drop.valueGc || 0)}</em>
                                </button>
                            )
                        })}
                    </div>
                )}
                {error && <p className="cases-trade-up-error" role="alert">{error}</p>}
                <footer className="cases-trade-up-actions">
                    <button type="button" onClick={onClose}>Cancel</button>
                    <button type="button" className="primary" disabled={!canCraft} onClick={craft}>Craft {nextRarity || 'next tier'}</button>
                </footer>
            </section>
        </div>
    )
}
