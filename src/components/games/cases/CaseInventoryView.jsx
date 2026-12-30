import { useState } from 'react'
import { formatCredits } from '../../../utils/simulationMath'
import CaseArt from './CaseArt'
import WearSpectrum from './WearSpectrum'
import { formatRelative, RARE_TIERS } from './caseCollectionViewModel'

/** @typedef {import('./caseCollectionViewModel').InventoryFilters} InventoryFilters */
/** @typedef {ReturnType<typeof import('./caseCollectionViewModel').getInventoryPage>} InventoryPage */
/** @typedef {ReturnType<typeof import('./caseCollectionViewModel').getInventoryFilterRows>} FilterRows */
/** @typedef {ReturnType<typeof import('./caseCollectionViewModel').getLockedPokedexSkins>} LockedSkins */
/** @typedef {ReturnType<typeof import('../../../hooks/useCaseCollection').useCaseCollection>} Collection */
/** @typedef {Pick<Collection, 'summary' | 'reset' | 'removeJunk' | 'toggleFavorite' | 'archiveDrop' | 'restoreDrop'> & {drops: readonly import('./caseCollectionViewModel').InventoryDrop[]}} Inventory */
/** @typedef {import('react').CSSProperties & {'--rarity'?: string}} RarityStyle */

const LOCKED_PAGE_SIZE = 24

function FavoriteIcon({ active }) {
    return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" className="cases-favorite-icon">
        <path d="m12 3 2.8 5.6 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.5l6.2-.9z" fill={active ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
}

/**
 * @param {{
 *   collection: Inventory, filters: InventoryFilters, filterRows: FilterRows, page: InventoryPage,
 *   lockedSkins: LockedSkins, lockedCount: number,
 *   onSearch: (value: string) => void, onSort: (value: string) => void,
 *   onRarity: (value: string) => void, onWear: (value: string) => void,
 *   onToggleFavorites: () => void, onToggleArchive: () => void,
 *   onPage: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   onExport: () => void, onImport: (file?: File) => void, onOpenTradeUp: () => void
 * }} props
 */
export default function CaseInventoryView({
    collection, filters, filterRows, page, lockedSkins, lockedCount,
    onSearch, onSort, onRarity, onWear, onToggleFavorites, onToggleArchive, onPage, onExport, onImport, onOpenTradeUp,
}) {
    const [lockedOpen, setLockedOpen] = useState(false)
    const [lockedPage, setLockedPage] = useState(1)
    const { search, sort, rarity, wear, favoritesOnly, showArchived } = filters
    const { inventoryRarityRows, inventoryWearRows } = filterRows
    const { inventoryPageCount, safeInventoryPage, pagedInventoryDrops } = page
    const lockedPageCount = Math.max(1, Math.ceil(lockedSkins.length / LOCKED_PAGE_SIZE))
    const safeLockedPage = Math.min(lockedPage, lockedPageCount)
    const pagedLockedSkins = lockedSkins.slice(
        (safeLockedPage - 1) * LOCKED_PAGE_SIZE,
        safeLockedPage * LOCKED_PAGE_SIZE,
    )
    return (
        <div className="cases-inventory-view">
            <header className="cases-inventory-head">
                <div>
                    <strong>Inventory</strong>
                    <small>
                        {collection.summary.activeDrops} active drops · {collection.summary.archivedDrops} archived · {formatCredits(collection.summary.totalValueGc || 0)} lifetime value
                    </small>
                </div>
                <div className="cases-inventory-actions">
                    <button type="button" data-inventory-action="trade-up" onClick={onOpenTradeUp}>Trade-up contract</button>
                    <button type="button" data-inventory-action="export" onClick={onExport}>Export</button>
                    <label data-inventory-action="import">
                        Import
                        <input type="file" accept="application/json,.json" onChange={e => { onImport(e.target.files?.[0]); e.target.value = '' }} />
                    </label>
                    <button type="button" data-inventory-action="archive" onClick={() => collection.removeJunk()}>
                        Remove junk
                    </button>
                    {collection.drops.length > 0 && (
                        <button type="button" data-inventory-action="reset" onClick={() => collection.reset()}>Reset</button>
                    )}
                </div>
            </header>
            <div className="cases-inventory-kpis" aria-label="Inventory summary">
                <span><small>Items</small><strong>{collection.summary.activeDrops}</strong></span>
                <span><small>Favorites</small><strong>{collection.summary.favoriteDrops}</strong></span>
                <span><small>Archived</small><strong>{collection.summary.archivedDrops}</strong></span>
                <span><small>Variants</small><strong>{collection.summary.uniqueVariants}</strong></span>
                <span><small>Best</small><strong>{formatCredits(collection.summary.bestValueGc || 0)}</strong></span>
            </div>
            <div className="cases-inventory-chips" aria-label="Inventory rarity filters">
                <button type="button" className={rarity === 'all' ? 'active' : ''} onClick={() => onRarity('all')}>All</button>
                {inventoryRarityRows.map(row => (
                    <button key={row.value} type="button" className={rarity === row.value ? 'active' : ''} onClick={() => onRarity(row.value)}>
                        {row.label} <b>{row.count}</b>
                    </button>
                ))}
            </div>
            <div className="cases-inventory-chips wear" aria-label="Inventory wear filters">
                <button type="button" className={wear === 'all' ? 'active' : ''} onClick={() => onWear('all')}>All wear</button>
                {inventoryWearRows.map(row => (
                    <button key={row.label} type="button" className={wear === row.label ? 'active' : ''} onClick={() => onWear(row.label)}>
                        {row.label} <b>{row.count}</b>
                    </button>
                ))}
            </div>
            <div className="cases-inventory-toolbar">
                <input
                    type="search"
                    className="cases-search"
                    aria-label="Search inventory"
                    value={search}
                    onChange={e => onSearch(e.target.value)}
                    placeholder="Search inventory..."
                />
                <select className="cases-rarity-select" value={sort} onChange={e => onSort(e.target.value)} aria-label="Sort inventory">
                    <option value="latest">Latest</option>
                    <option value="value">Highest value</option>
                    <option value="profit">Best profit</option>
                    <option value="float">Lowest float</option>
                    <option value="name">Name</option>
                    <option value="case">Case source</option>
                </select>
                <button type="button" className={favoritesOnly ? 'active' : ''} onClick={onToggleFavorites}>
                    Favorites
                </button>
                <button type="button" className={showArchived ? 'active' : ''} onClick={onToggleArchive}>
                    Archive
                </button>
            </div>
            {pagedInventoryDrops.length === 0 ? (
                <p className="cases-empty">{collection.drops.length === 0 ? 'Inventory empty. Open cases to start collecting drops.' : 'No inventory items match those filters.'}</p>
            ) : (
                <>
                    <div className="cases-inventory-grid">
                        {pagedInventoryDrops.map(drop => (
                            <article
                                key={drop.dropId}
                                className={`cases-inventory-card ${RARE_TIERS.has(drop.rarity || '') ? 'rare' : ''} ${drop.favorite ? 'favorite' : ''} ${drop.archived ? 'archived' : ''}`}
                                style={/** @type {RarityStyle} */ ({ '--rarity': drop.color })}
                                title={`${drop.name} · ${drop.wear} · ${drop.caseName || 'Case'}`}
                            >
                                <button
                                    type="button"
                                    className="cases-inventory-favorite"
                                    data-inventory-action="favorite"
                                    aria-pressed={!!drop.favorite}
                                    aria-label={drop.favorite ? 'Remove favorite' : 'Favorite item'}
                                    onClick={() => collection.toggleFavorite(drop.dropId)}
                                >
                                    <FavoriteIcon active={drop.favorite} />
                                </button>
                                <strong>{formatCredits(drop.valueGc || 0)}</strong>
                                <CaseArt src={drop.image} alt={drop.name} kind={drop.name} rarity={drop.rarity} loading="eager" />
                                <small>
                                    {drop.statTrak && <em className="cases-tag-st">ST™</em>}
                                    {drop.souvenir && <em className="cases-tag-sv">SV</em>}
                                    {drop.name}
                                </small>
                                <span className="cases-inventory-meta">
                                    <b>{drop.rarity}</b>
                                    <em>{drop.wearShort} · {drop.float?.toFixed(3) ?? '—'}</em>
                                </span>
                                <WearSpectrum float={drop.float} wearShort={drop.wearShort} />
                                <span className="cases-inventory-source">{drop.caseName || 'Case'} · {formatRelative(drop.ts)}</span>
                                <button
                                    type="button"
                                    className="cases-inventory-archive"
                                    data-inventory-action={drop.archived ? 'restore' : 'archive'}
                                    onClick={() => drop.archived ? collection.restoreDrop(drop.dropId) : collection.archiveDrop(drop.dropId)}
                                >
                                    {drop.archived ? 'Restore' : 'Archive'}
                                </button>
                            </article>
                        ))}
                    </div>
                    <div className="cases-inventory-pager">
                        <button type="button" disabled={safeInventoryPage <= 1} onClick={() => onPage(page => Math.max(1, page - 1))}>Prev</button>
                        <span>{safeInventoryPage} / {inventoryPageCount}</span>
                        <button type="button" disabled={safeInventoryPage >= inventoryPageCount} onClick={() => onPage(page => Math.min(inventoryPageCount, page + 1))}>Next</button>
                    </div>
                </>
            )}
            {lockedSkins.length > 0 && (
                <details
                    className="cases-locked-catalog"
                    open={lockedOpen}
                    onToggle={event => {
                        const nextOpen = event.currentTarget.open
                        setLockedOpen(nextOpen)
                        if (nextOpen) setLockedPage(pageNumber => Math.min(pageNumber, lockedPageCount))
                    }}
                >
                    <summary>{lockedCount} locked catalog skins</summary>
                    {!lockedOpen && (
                        <div className="cases-locked-catalog-index" aria-hidden="true">
                            {lockedSkins.map(skin => (
                                <span key={`locked-index-${skin.key}`} aria-label={`Locked skin ${skin.name}`} />
                            ))}
                        </div>
                    )}
                    {lockedOpen === true && (
                        <>
                            <div className="cases-collection-grid">
                                {pagedLockedSkins.map(skin => (
                                    <div key={skin.key} className="cases-skin-card cases-skin-locked" style={/** @type {RarityStyle} */ ({ '--rarity': skin.color })} aria-label={`Locked skin ${skin.name}`}>
                                        <CaseArt src={skin.image} alt={skin.name} kind={skin.name} rarity={skin.rarity} loading="eager" />
                                        <small className="cases-locked-name">{skin.name}</small>
                                        <span className="cases-skin-meta">
                                            <em>{skin.rarity}</em>
                                            <strong>locked</strong>
                                        </span>
                                    </div>
                                ))}
                            </div>
                            {lockedPageCount > 1 && (
                                <div className="cases-inventory-pager cases-locked-pager">
                                    <button type="button" disabled={safeLockedPage <= 1} onClick={() => setLockedPage(pageNumber => Math.max(1, pageNumber - 1))}>Prev</button>
                                    <span>{safeLockedPage} / {lockedPageCount}</span>
                                    <button type="button" disabled={safeLockedPage >= lockedPageCount} onClick={() => setLockedPage(pageNumber => Math.min(lockedPageCount, pageNumber + 1))}>Next</button>
                                </div>
                            )}
                        </>
                    )}
                </details>
            )}
        </div>
    )
}
