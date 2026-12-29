import { useState } from 'react'
import { formatCredits } from '../../../utils/simulationMath'
import CaseArt from './CaseArt'
import { CASE_CATEGORIES, casePriceBand } from './caseEconomy'

const INITIAL_CASE_GRID_LIMIT = 12
const PREVIEW_ROW_CAP = 2
const PREVIEW_TILE_CAP = 10

/** @typedef {import('./caseCatalogViewModel').CatalogCase} CatalogCase */
/** @typedef {import('./caseCatalogViewModel').CatalogItem} CatalogItem */
/** @typedef {{value: string, label: string, description: string}} Category */
/** @typedef {{count: number, minPriceGc: number, maxPriceGc: number, band: string}} CategoryStats */
/** @typedef {{key: string, label: string, color?: string | null, pct: number}} DropOddsRow */
/** @typedef {import('react').CSSProperties & {'--rarity'?: string, '--row-offset'?: string, '--row-duration'?: string}} CatalogStyle */

/** @param {{category: Category, stats: CategoryStats}} props */
export function CaseCategorySummary({ category, stats }) {
    return (
        <div className="cases-room-summary" aria-live="polite">
            <div>
                <span>{category.label}</span>
                <strong>{stats.count} cases</strong>
                <em>{category.description}</em>
            </div>
            <div className="cases-room-priceband">
                <span>{stats.band}</span>
                <strong>
                    {stats.minPriceGc > 0
                        ? `${formatCredits(stats.minPriceGc)} - ${formatCredits(stats.maxPriceGc)}`
                        : 'Loading'}
                </strong>
                <em>category price range</em>
            </div>
        </div>
    )
}

/** @param {{caseName: string, rows: readonly DropOddsRow[]}} props */
export function CaseDropOdds({ caseName, rows }) {
    if (rows.length === 0) return null
    return (
        <section className="cases-drop-odds" aria-label={`${caseName} drop odds by rarity`}>
            <header className="cases-drop-odds-head">
                <strong>Drop odds</strong>
                <small>chance per opened drop</small>
            </header>
            <ul className="cases-drop-odds-list">
                {rows.map(row => (
                    <li key={row.key} className="cases-drop-odds-row" style={/** @type {CatalogStyle} */ ({ '--rarity': row.color || 'var(--accent, #ffd166)' })}>
                        <span className="cases-drop-odds-label">
                            <i aria-hidden="true" />
                            {row.label}
                        </span>
                        <span className="cases-drop-odds-bar" aria-hidden="true">
                            <b style={{ width: `${Math.min(100, Math.max(2, row.pct))}%` }} />
                        </span>
                        <strong className="cases-drop-odds-pct">{row.pct >= 0.1 ? row.pct.toFixed(2) : row.pct.toFixed(3)}%</strong>
                    </li>
                ))}
            </ul>
        </section>
    )
}

/** @param {{activeCase: CatalogCase, casePrice: number, rows: readonly (readonly CatalogItem[])[]}} props */
function CaseReelPreview({ activeCase, casePrice, rows }) {
    const visibleRows = rows.slice(0, PREVIEW_ROW_CAP)
    return (
        <section className="cases-market-reel" aria-label={`${activeCase.name} drop reel preview`}>
            <header className="cases-market-reel-head">
                <span>{activeCase.items.length} possible drops</span>
                <strong>{activeCase.name}</strong>
                <em>{formatCredits(casePrice)} open · Base EV {formatCredits(activeCase.evGc || 0)}</em>
            </header>
            <div className="cases-market-reel-window" aria-hidden="true">
                {visibleRows.map((row, rowIndex) => (
                    <div
                        key={`preview-${activeCase.id}-${rowIndex}`}
                        className="cases-preview-row"
                        style={/** @type {CatalogStyle} */ ({
                            '--row-offset': `${-56 - rowIndex * 22}px`,
                            '--row-duration': `${34 + rowIndex * 5}s`,
                        })}
                    >
                        {row.slice(0, PREVIEW_TILE_CAP).map((item, itemIndex) => (
                            <span
                                key={`${rowIndex}-${itemIndex}-${item.id}`}
                                className="cases-preview-tile"
                                style={/** @type {CatalogStyle} */ ({ '--rarity': item.color })}
                            >
                                <CaseArt src={item.image} alt="" kind={item.name} rarity={item.rarity} width={48} height={36} />
                                <em>{formatCredits(item.valueGc || item.multiplier || 0)}</em>
                            </span>
                        ))}
                    </div>
                ))}
                <span className="cases-market-pointer" />
            </div>
        </section>
    )
}

/**
 * @param {{
 *   activeCase?: CatalogCase, casePrice: number, casePhase: string, running: boolean,
 *   category: string, categoryLabel: string, categoryCases: readonly CatalogCase[], categoryStats: Record<string, CategoryStats>,
 *   collapsed: boolean, loading: boolean, search: string,
 *   previewRows: readonly (readonly CatalogItem[])[] | null,
 *   onToggle: () => void, onSearch: (search: string) => void,
 *   onCategory: (category: string) => void, onCase: (id: string) => void
 * }} props
 */
export function CaseCatalogBrowser({
    activeCase, casePrice, casePhase, running, category, categoryLabel, categoryCases, categoryStats,
    collapsed, loading, search, previewRows, onToggle, onSearch, onCategory, onCase,
}) {
    const [showAllCases, setShowAllCases] = useState(false)
    const isSearching = search.trim().length > 0
    const visibleCases = isSearching || showAllCases
        ? categoryCases
        : categoryCases.slice(0, INITIAL_CASE_GRID_LIMIT)
    const hiddenCaseCount = Math.max(0, categoryCases.length - visibleCases.length)

    return (
        <>
            <button
                type="button"
                className="cases-browser-toggle"
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Show case browser' : 'Hide case browser'}
                onClick={onToggle}
            >
                {collapsed
                    ? `Change case (${categoryStats[category]?.count || 0} in ${categoryLabel})`
                    : 'Hide case browser'}
            </button>
            {!collapsed && (
                <>
                    <div className="cases-category-row">
                        {CASE_CATEGORIES.map(c => (
                            <button key={c.value} className={`cases-category-chip ${category === c.value ? 'active' : ''}`} disabled={running} onClick={() => onCategory(c.value)} aria-label={`${c.label} cases`} aria-pressed={category === c.value}>
                                <span>{c.label}</span>
                                <strong>{categoryStats[c.value]?.count || 0}</strong>
                                <em>{categoryStats[c.value]?.band || 'Budget'}</em>
                            </button>
                        ))}
                        <input
                            type="search"
                            className="cases-search cases-grid-search"
                            placeholder="Filter cases..."
                            aria-label="Filter cases"
                            value={search}
                            onChange={e => onSearch(e.target.value)}
                        />
                    </div>
                    {activeCase && previewRows && previewRows.length > 0 && (
                        <CaseReelPreview activeCase={activeCase} casePrice={casePrice} rows={previewRows} />
                    )}
                    <div className="cases-case-grid" aria-busy={loading}>
                        {loading && categoryCases.length === 0 ? (
                            Array.from({ length: 8 }, (_, i) => (
                                <div key={`case-skeleton-${i}`} className="cases-case-card cases-case-skeleton" aria-hidden="true">
                                    <span className="cases-skeleton-img" />
                                    <span className="cases-skeleton-line short" />
                                    <span className="cases-skeleton-line" />
                                </div>
                            ))
                        ) : categoryCases.length === 0 ? (
                            <p className="cases-empty-grid" role="status">No cases match this search or category.</p>
                        ) : visibleCases.map(c => (
                            <button
                                key={c.id}
                                className={`cases-case-card ${activeCase?.id === c.id ? 'active' : ''} ${(casePhase === 'arming' || casePhase === 'lid') && activeCase?.id === c.id ? 'is-lifting' : ''}`}
                                disabled={running}
                                onClick={() => onCase(c.id)}
                                title={`${c.name} · ${formatCredits(c.openPriceGc || 0)} · ${c.items.length} items · Base EV ${formatCredits(c.evGc || 0)} · ${c.volatility?.label || 'volatility'}`}
                            >
                                <CaseArt src={c.image} alt={c.name} kind={c.type || c.category || c.name} category={c.category} width={120} height={90} />
                                <strong className="cases-case-price">{formatCredits(c.openPriceGc || 0)}</strong>
                                <span title={c.name}>{c.name}</span>
                                <em>{casePriceBand(c.openPriceGc)} · {c.items.length} items · {c.type || 'Case'}</em>
                                <div className="cases-case-metrics" aria-label="Expected value and volatility">
                                    <b>Base EV {formatCredits(c.evGc || 0)}</b>
                                    <b>{c.volatility?.label || 'Stable'}</b>
                                </div>
                                <div className="cases-rare-preview" aria-label="Rare item preview">
                                    {(c.rarePreview || []).slice(0, 3).map(item => (
                                        <i key={item.id} title={`${item.name} · ${item.rarity || 'Rare'}`} style={/** @type {CatalogStyle} */ ({ '--rarity': item.color })}>
                                            <CaseArt src={item.image} alt="" kind={item.name} rarity={item.rarity} width={28} height={28} />
                                        </i>
                                    ))}
                                </div>
                            </button>
                        ))}
                    </div>
                    {hiddenCaseCount > 0 && (
                        <button
                            type="button"
                            className="cases-browser-toggle"
                            onClick={() => setShowAllCases(true)}
                        >
                            Show all {categoryCases.length} cases (+{hiddenCaseCount} more)
                        </button>
                    )}
                </>
            )}
        </>
    )
}
