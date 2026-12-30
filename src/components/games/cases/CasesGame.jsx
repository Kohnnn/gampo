// CasesGame — Wave 31 rewrite.
//
// What changed:
//   - Loads the playable case roster from `/data/cs-cases.json` (60 cases).
//   - Loads the full collection catalog (~2,000 unique skins) on demand.
//   - Collection view replaces the old grid: searchable, rarity-filtered,
//     shows discovered/total per crate + a global completion bar. No selling.
//   - Multi-row simultaneous open: pick 1 / 3 / 5 / 10 rows; every row spins
//     independently with its own carousel, all settle within the 3.5s window.
//   - Each drop rolls a wear condition + StatTrak / souvenir flag from the
//     skin's wear range so float and StatTrak count as separate collection
//     variants.
//   - Case grid replaces the old tier-chip + thin row layout. Type/value
//     categories filter the grid; expanded peek panel shows the full contents.
//   - SFX: open / tick / land / rare / reveal / win / lose all wired through
//     the procedural 16-bit binaries from Wave 29.
//   - Animations preserved: 3.5s cubic-out reel, anchor scale, rare burst.
//
// Math note: opening N rows still uses one stake per row. Wear adjusts the
// multiplier slightly so a Factory New 4× becomes 4.4× and a Battle-Scarred
// 4× becomes 3.4× (cosmetic — keeps the math contract simple).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { useCaseCollection } from '../../../hooks/useCaseCollection'
import { useCsCollection } from '../../../hooks/useCsCollection'
import { recordCaseDrop as recordProgressCaseDrop } from '../../../hooks/useProgress'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits } from '../../../utils/simulationMath'
import { getBigWinThreshold,
    BigWinOverlay,
    GameShell,
    RecentResultsStrip,
    useGameSession,
    MultiplierBadge,
    ResultToast,
    ActionLockOverlay,
    CoreStageFrame,
    ROUND_EVENTS,
    useRoundMachine,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import EducationPanel from '../../EducationPanel'
import { haptic, cancelHaptics } from '../../../utils/haptics'
import { useSettings } from '../../../hooks/useSettings'
import {
    CASE_LID_LIFT_MS,
    CASE_LIGHT_SWEEP_LEAD_MS,
    CASE_PRIZE_INDEX,
    CASE_PRIZE_ZOOM_LEAD_MS,
    CASE_REVEAL_MS,
    CASE_SETTLE_PAD_MS,
    CASE_TILE_GAP_PX,
    CASE_TILE_PX,
    CASE_VISIBLE_PHASES,
    casePhaseLabel,
    applyCaseAccounting,
    finalPrizeOffset,
    getCaseReelMetrics,
    getCaseReelStartOffset,
    caseReelCenterIndex,
    hasReachedCasePhase,
    pickCelebrationDrop,
    pickHighestRarityRole,
    reelPhysicsEase,
    shouldPlayRarityStinger,
} from './casesAnimation'
import { createCaseOpeningRound } from './caseOpening'
import CaseArt from './CaseArt'
import { caseDisclosure } from './caseDisclosure'
import { useCasesManifest } from './useCasesManifest'
import { CaseCatalogBrowser, CaseCategorySummary, CaseDropOdds } from './CaseCatalogView'
import CaseFairnessPanel from './CaseFairnessPanel'
import CaseInventoryView from './CaseInventoryView'
import CaseTradeUpPanel from './CaseTradeUpPanel'
import WearSpectrum from './WearSpectrum'
import { filterCasesForBrowser, getCaseReelPreview } from './caseCatalogViewModel'
import {
    filterHistoryDrops,
    formatRelative,
    getCaseSessionStats,
    getInventoryFilterRows,
    getInventoryPage,
    getLockedPokedexSkins,
    RARE_TIERS,
    RARITY_FILTERS,
    selectInventoryDrops,
} from './caseCollectionViewModel'
import {
    CASE_CATEGORIES,
    caseCategoryStats,
    caseDropOdds,
    casePriceBand,
    filterCasesByCategory,
    roundGc,
    roundSignedGc,
} from './caseEconomy'
import './cases.css'
import {
    clearPendingCaseRound,
    hasSettledCaseRound,
    readPendingCaseRound,
    writePendingCaseRound,
} from './casePendingRecovery'
import { useGameBgm } from '../../../audio/useBgm'
import StreakGauge from './StreakGauge'
import confetti from 'canvas-confetti'
const ROW_OPTIONS = [1, 3, 5, 10]
// C2: the reel travels this many px PAST its final resting offset, then eases
// back, so the landing reads as momentum rather than a hard stop.
const CASE_REEL_OVERSHOOT_PX = 46
// C5: in a ×10 bulk open the rows settle in a staggered cascade (this many ms
// apart) rather than all at once, so the grid resolves like a wave and the
// best drop can finish with a finale pulse.
const CASE_MULTI_SETTLE_STAGGER_MS = 110

// Keep the featured-drop rail deterministic and sourced from the selected
// case's actual table. A single item per rarity tier makes the showcase read
// as a useful preview instead of three repeated thumbnails from a sparse
// manifest. The fallback order still prefers the most valuable distinct drops.
const FEATURED_DROP_RANK = new Map([
    ['Contraband', 6],
    ['★', 6],
    ['Extraordinary', 5],
    ['Covert', 4],
    ['Classified', 3],
    ['Restricted', 2],
    ['Mil-Spec Grade', 1],
    ['Industrial Grade', 0],
    ['Consumer Grade', 0],
])

function getFeaturedCaseDrops(caseData, limit = 4) {
    const items = Array.isArray(caseData?.items) ? caseData.items : []
    const ranked = items
        .filter(item => item && item.id)
        .slice()
        .sort((a, b) => {
            const aRank = a.isRare ? 6 : (FEATURED_DROP_RANK.get(a.rarity) || 0)
            const bRank = b.isRare ? 6 : (FEATURED_DROP_RANK.get(b.rarity) || 0)
            return bRank - aRank || (Number(b.valueGc) || Number(b.multiplier) || 0) - (Number(a.valueGc) || Number(a.multiplier) || 0) || String(a.name || '').localeCompare(String(b.name || ''))
        })
    const selected = []
    const usedRarities = new Set()
    for (const item of ranked) {
        const rarityKey = item.isRare ? 'Rare special' : (item.rarity || 'Unknown')
        if (!usedRarities.has(rarityKey)) {
            selected.push(item)
            usedRarities.add(rarityKey)
        }
        if (selected.length >= limit) break
    }
    if (selected.length < limit) {
        const selectedIds = new Set(selected.map(item => item.id))
        for (const item of ranked) {
            if (selectedIds.has(item.id)) continue
            selected.push(item)
            selectedIds.add(item.id)
            if (selected.length >= limit) break
        }
    }
    return selected
}

function getWearFloatPercent(value) {
    const floatValue = Number(value)
    if (!Number.isFinite(floatValue)) return 0
    return Math.min(100, Math.max(0, floatValue * 100))
}

function cubicOut(t) {
    return 1 - Math.pow(1 - t, 3)
}

function getCaseArtPreloadSource(source) {
    if (!source || typeof source !== 'string') return ''
    try {
        const parsed = new URL(source, window.location.href)
        const host = parsed.hostname.toLowerCase()
        if (host === 'community.akamai.steamstatic.com' || host === 'steamcdn-a.akamaihd.net') {
            return `/api/cases/img?u=${encodeURIComponent(source)}`
        }
    } catch {
        return source
    }
    return source
}

export function CaseReelTile({
    item,
    rowIndex,
    tileIndex,
    targetReady,
    isPrize,
    compact = false,
}) {
    const isTarget = tileIndex === CASE_PRIZE_INDEX
    const rarityHighlight = Boolean(item.isRare)
        || RARE_TIERS.has(item.rarity)
        || /(?:knife|glove|karambit|bayonet|butterfly|huntsman|talon|dagger|bowie)/i.test(item.name || '')
    const displayName = `${item.statTrak ? 'ST™ ' : ''}${item.souvenir ? 'SV ' : ''}${item.name}`
    return (
        <div
            key={`${rowIndex}-${tileIndex}-${item.id}-${item.variantKey || 'base'}`}
            className={`cases-carousel-tile ${compact ? 'is-mini' : ''} ${targetReady ? 'is-target' : ''} ${isPrize ? 'is-prize' : ''} ${rarityHighlight ? 'is-rarity-highlight' : ''}`}
            style={{ borderColor: item.color, '--rarity': item.color }}
            data-case-target={isTarget ? 'true' : undefined}
            data-case-outcome-id={item.skinId || item.id}
            data-case-outcome-variant={item.variantKey || ''}
        >
            <span className="cases-rarity-backdrop" aria-hidden="true" />
            <CaseArt
                src={item.image}
                alt={item.name}
                kind={item.name}
                rarity={item.rarity}
                loading={tileIndex >= CASE_PRIZE_INDEX - 4 && tileIndex <= CASE_PRIZE_INDEX + 4 ? 'eager' : 'lazy'}
            />
            <small>{displayName}</small>
            {item.valueGc != null && (
                <em className="cases-carousel-value">{formatCredits(item.valueGc)}</em>
            )}
            {item.marketPriceUsd != null && item.marketPriceUsd > 0 && (
                <em className="cases-market-price">Market ${Number(item.marketPriceUsd).toFixed(2)}</em>
            )}
            <span className="cases-rarity-beam" aria-hidden="true" />
        </div>
    )
}

/** A precision, purely decorative pointer that keeps the live reel centerline
 * legible at every viewport size. The SVG is self-contained so the cases game
 * remains visually complete when lazy-loaded on its own. */
export function CasePrecisionPointer({ compact = false }) {
    return (
        <span className={`cases-precision-pointer${compact ? ' is-compact' : ''}`} aria-hidden="true">
            <svg viewBox="0 0 48 132" focusable="false" role="presentation">
                <defs>
                    <linearGradient id="casePointerMetal" x1="0" x2="1" y1="0" y2="1">
                        <stop offset="0" stopColor="#f8fbff" stopOpacity=".95" />
                        <stop offset=".35" stopColor="#7d8ca5" />
                        <stop offset=".7" stopColor="#1e293b" />
                        <stop offset="1" stopColor="#dbeafe" stopOpacity=".75" />
                    </linearGradient>
                    <linearGradient id="casePointerBeam" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0" stopColor="#fff" stopOpacity=".98" />
                        <stop offset=".35" stopColor="#ffd166" stopOpacity=".9" />
                        <stop offset="1" stopColor="#ffd166" stopOpacity="0" />
                    </linearGradient>
                    <filter id="casePointerGlow" x="-100%" y="-20%" width="300%" height="140%">
                        <feGaussianBlur stdDeviation="2.6" result="blur" />
                        <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                    </filter>
                </defs>
                <path className="cases-pointer-beam" d="M24 34 L24 128" stroke="url(#casePointerBeam)" strokeWidth="2" filter="url(#casePointerGlow)" />
                <path className="cases-pointer-beam-soft" d="M24 34 L24 128" stroke="#ffd166" strokeOpacity=".2" strokeWidth="8" />
                <path d="M10 6 Q24 0 38 6 L34 28 Q24 34 14 28 Z" fill="url(#casePointerMetal)" stroke="#e2e8f0" strokeOpacity=".75" strokeWidth="1.3" />
                <path d="M15 10 Q24 6 33 10" fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="1" />
                <circle cx="24" cy="28" r="4.3" fill="#0b1220" stroke="#ffd166" strokeWidth="1.8" />
                <circle cx="24" cy="28" r="1.4" fill="#fff" />
                <path d="M16 35 H32" stroke="#ffd166" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
        </span>
    )
}

export function CaseMultiOpenGrid({
    activeCase,
    casePhase,
    results,
    trackOffsets,
    tracks,
    settledRows = [],
    finaleRow = -1,
    tickFlash = false,
}) {
    const revealReady = hasReachedCasePhase(casePhase, 'reveal') || results.length > 0
    const settledSet = new Set(settledRows)
    return (
        <div className="cases-multi-open-grid" data-case-layout="multi-grid" aria-label="Bulk case opening reels">
            {tracks.map((track, rowIndex) => {
                const result = results[rowIndex]
                const target = track[CASE_PRIZE_INDEX] || result || track[0]
                const isRare = result && RARE_TIERS.has(result.rarity)
                const profit = Number(result?.profitGc) || 0
                const rowSettled = settledSet.has(rowIndex)
                const isFinale = rowIndex === finaleRow
                return (
                    <article
                        key={`bulk-${rowIndex}-${target?.variantKey || target?.id || rowIndex}`}
                        className={`cases-multi-slot ${result ? 'is-settled' : ''} ${rowSettled ? 'is-row-settled' : ''} ${isFinale ? 'is-finale' : ''} ${isRare ? 'rare' : ''} ${result?.statTrak ? 'stattrak' : ''} ${result?.souvenir ? 'souvenir' : ''}`}
                        style={{ '--rarity': result?.color || target?.color || '#ffd166' }}
                        data-case-row-index={rowIndex}
                        data-case-outcome-id={result?.skinId || result?.id || target?.skinId || target?.id || ''}
                        data-case-outcome-variant={result?.variantKey || target?.variantKey || ''}
                    >
                        <header className="cases-multi-slot-head">
                            <span>#{rowIndex + 1}</span>
                            <strong>{activeCase?.name || 'Case'}</strong>
                            <em>{result ? (isFinale ? 'Top drop' : 'Landed') : casePhaseLabel(casePhase, 1)}</em>
                        </header>
                        <div className={`cases-mini-reel-frame${tickFlash ? ' is-ticking' : ''}`}>
                            <div
                                className={`cases-carousel-track cases-mini-reel-track${rowSettled && !result ? ' is-settling' : ''}`}
                                style={{
                                    transform: `translate(${trackOffsets[rowIndex] || 0}px, -50%)`,
                                    transition: result || casePhase !== 'idle' ? 'none' : undefined,
                                }}
                            >
                                {track.map((item, tileIndex) => {
                                    const isTarget = tileIndex === CASE_PRIZE_INDEX
                                    return (
                                        <CaseReelTile
                                            key={`${rowIndex}-${tileIndex}-${item.id}-${item.variantKey || 'base'}`}
                                            item={item}
                                            rowIndex={rowIndex}
                                            tileIndex={tileIndex}
                                            compact
                                            targetReady={isTarget && revealReady}
                                            isPrize={isTarget && results.length > 0}
                                        />
                                    )
                                })}
                            </div>
                            <span className="cases-carousel-pointer cases-mini-pointer" />
                            <CasePrecisionPointer compact />
                        </div>
                        {result ? (
                            <div className="cases-mini-result">
                                <CaseArt src={result.image} alt={result.name} kind={result.name} rarity={result.rarity} />
                                <div>
                                    <span className="cases-mini-badges">
                                        {result.statTrak && <b className="stattrak">ST™</b>}
                                        {result.souvenir && <b className="souvenir">SV</b>}
                                        {result.rarity && <b>{result.rarity}</b>}
                                    </span>
                                    <strong>{result.name}</strong>
                                    <em>{result.wearShort} · {result.float?.toFixed(3) ?? '—'}</em>
                                </div>
                                <aside>
                                    <strong>{formatCredits(result.valueGc || 0)}</strong>
                                    <small className={profit >= 0 ? 'pos' : 'neg'}>{profit >= 0 ? '+' : ''}{formatCredits(profit)}</small>
                                </aside>
                            </div>
                        ) : (
                            <div className="cases-mini-armed">
                                <span>{target?.rarity || 'Rolling'}</span>
                                <strong>{casePhaseLabel(casePhase, 1)}</strong>
                            </div>
                        )}
                    </article>
                )
            })}
        </div>
    )
}

function CaseBetRail({ activeCase, balance, casePrice, rows, totalStake }) {
    return (
        <aside className="cases-bet-rail" aria-label="Case stake summary">
            <div className="cases-bet-rail-head">
                <span>Practice case</span>
                <strong>{activeCase?.name || 'Loading case'}</strong>
            </div>
            <div className="cases-bet-readout">
                <small>Case price</small>
                <strong>{formatCredits(casePrice)}</strong>
            </div>
            <div className="cases-bet-grid">
                <span>
                    <small>Rows</small>
                    <strong>{rows}</strong>
                </span>
                <span>
                    <small>Total stake</small>
                    <strong>{formatCredits(totalStake)}</strong>
                </span>
                <span>
                    <small>Balance</small>
                    <strong>{formatCredits(balance || 0)}</strong>
                </span>
                <span>
                    <small>Mode</small>
                    <strong>{rows === 1 ? 'Single' : rows === 10 ? 'Bulk' : 'Multi'}</strong>
                </span>
            </div>
            <p>No real items, trades, withdrawals, or markets. GamPo uses fake credits and local simulator inventory.</p>
        </aside>
    )
}

function CaseRightPanel({
    activeCase,
    casesReady,
    openButtonRef,
    allCases,
    autoOpen,
    autoPanelOpen,
    autoPreset,
    autoRoundsLeft,
    autoSessionProfit,
    autoSpeed,
    autoStopLoss,
    autoStopProfit,
    autoStopRare,
    balance,
    casePrice,
    caseSwitchSearch,
    caseUxStats,
    collection,
    inventoryShowArchived,
    isHolding,
    handleOpenMouseDown,
    handleOpenMouseUp,
    quickOpen,
    results,
    rows,
    running,
    setAutoPanelOpen,
    setAutoPreset,
    setAutoSpeed,
    setAutoStopLoss,
    setAutoStopProfit,
    setAutoStopRare,
    setCaseSwitchSearch,
    setInventoryShowArchived,
    setQuickOpen,
    setView,
    selectCase,
    selectRows,
    skipCaseAnimation,
    startCaseAuto,
    stopCaseAuto,
    performPlay,
    totalStake,
    view,
}) {
    const caseQuery = caseSwitchSearch.trim().toLowerCase()
    const switcherCases = (allCases || [])
        .filter(c => !caseQuery || c.name.toLowerCase().includes(caseQuery) || (c.type || '').toLowerCase().includes(caseQuery))
        .slice(0, 8)
    return (
        <aside className="cases-right-panel" data-case-panel="commands" data-ux-surface="controls" aria-label="Cases controls and stats">
            <section className="cases-control-card cases-control-primary cases-primary-action-bar" data-case-action-bar="primary">
                <header className="cases-right-selected">
                    {activeCase && <CaseArt src={activeCase.image} alt="" kind={activeCase.type || activeCase.category || activeCase.name} category={activeCase.category} />}
                    <div>
                        <span>Selected case</span>
                        <strong>{activeCase?.name || 'Loading case'}</strong>
                        <em>{activeCase ? `${activeCase.items.length} drops · ${casePriceBand(casePrice)}` : 'Preparing manifest'}</em>
                    </div>
                </header>
                <div className="cases-view-switch" role="group" aria-label="Cases view">
                    <button type="button" className={view === 'open' ? 'active' : ''} onClick={() => setView('open')}>Open</button>
                    <button type="button" className={view === 'history' ? 'active' : ''} onClick={() => setView('history')}>History</button>
                    <button type="button" className={view === 'pokedex' ? 'active' : ''} onClick={() => setView('pokedex')}>Inventory</button>
                </div>
                <div className="cases-row-switch cases-row-switch-merged" role="group" aria-label="Open mode (rows per open)">
                    {ROW_OPTIONS.map(n => (
                        <button key={n} type="button" className={rows === n ? 'active' : ''} aria-pressed={rows === n} disabled={running} onClick={() => selectRows(n)}>
                            {n === 1 ? 'Single' : n === 10 ? 'Bulk ×10' : `Multi ×${n}`}
                        </button>
                    ))}
                </div>
                <div className="cases-quick-auto">
                    <button type="button" data-case-action="quick-toggle" aria-pressed={quickOpen} className={quickOpen ? 'active' : ''} disabled={running} onClick={() => setQuickOpen(v => !v)}>
                        Quick {quickOpen ? 'on' : 'off'}
                    </button>
                    <button type="button" data-case-action="auto-settings" aria-expanded={autoPanelOpen} className={autoOpen ? 'active' : ''} disabled={running && !autoOpen} onClick={() => setAutoPanelOpen(v => !v)}>
                        Auto {autoOpen ? 'running' : 'setup'}
                    </button>
                </div>
                {autoPanelOpen && (
                    <div className="cases-auto-panel" aria-label="Auto open settings">
                        <div className="cases-auto-presets" role="group" aria-label="Auto count">
                            {['10', '25', '50', 'infinite'].map(preset => (
                                <button key={preset} type="button" className={autoPreset === preset ? 'active' : ''} onClick={() => setAutoPreset(preset)}>
                                    {preset === 'infinite' ? '∞' : preset}
                                </button>
                            ))}
                        </div>
                        <label>
                            Speed
                            <select value={autoSpeed} onChange={e => setAutoSpeed(e.target.value)}>
                                <option value="normal">Normal</option>
                                <option value="turbo">Turbo</option>
                                <option value="slow">Slow</option>
                            </select>
                        </label>
                        <label>
                            Stop profit
                            <input value={autoStopProfit} onChange={e => setAutoStopProfit(e.target.value)} inputMode="decimal" placeholder="0 = off" />
                        </label>
                        <label>
                            Stop loss
                            <input value={autoStopLoss} onChange={e => setAutoStopLoss(e.target.value)} inputMode="decimal" placeholder="0 = off" />
                        </label>
                        <label className="cases-auto-check">
                            <input type="checkbox" checked={autoStopRare} onChange={e => setAutoStopRare(e.target.checked)} />
                            <span>Stop on rare / StatTrak</span>
                        </label>
                    </div>
                )}
                <div className="cases-auto-status">
                    <span><small>Stake</small><strong>{formatCredits(totalStake)}</strong></span>
                    <span><small>Auto left</small><strong>{autoOpen ? (autoRoundsLeft === Infinity ? '∞' : autoRoundsLeft) : 'Off'}</strong></span>
                    <span className={autoSessionProfit >= 0 ? 'pos' : 'neg'}><small>Auto P/L</small><strong>{autoSessionProfit >= 0 ? '+' : ''}{formatCredits(autoSessionProfit)}</strong></span>
                </div>
                <button
                    ref={openButtonRef}
                    type="button"
                    className={`cases-right-cta ${isHolding ? 'is-auto-arming' : ''}`}
                    data-game-action={results.length > 0 ? 'case-open-again' : 'case-open'}
                    data-ux-primary-action
                    aria-label={`${results.length > 0 ? 'OPEN AGAIN' : 'OPEN CASE'} for ${formatCredits(totalStake)}`}
                    onClick={() => performPlay({ betAmount: casePrice })}
                    onMouseDown={handleOpenMouseDown}
                    onMouseUp={handleOpenMouseUp}
                    onMouseLeave={handleOpenMouseUp}
                    onTouchStart={handleOpenMouseDown}
                    onTouchEnd={handleOpenMouseUp}
                    disabled={running || !casesReady || balance < totalStake}
                >
                    {results.length > 0 ? `OPEN AGAIN (${formatCredits(totalStake)})` : `OPEN CASE ×${rows} (${formatCredits(totalStake)})`}
                </button>
                <div className="cases-side-actions">
                    <button type="button" data-case-action={autoOpen ? 'auto-stop' : 'auto-start'} onClick={autoOpen ? stopCaseAuto : startCaseAuto} disabled={!casesReady || (running && !autoOpen)}>
                        {autoOpen ? 'Stop auto' : 'Start auto'}
                    </button>
                    <button type="button" onClick={skipCaseAnimation} disabled={!running}>
                        Skip
                    </button>
                </div>
            </section>

            <section className="cases-control-card cases-switcher-card">
                <header>
                    <strong>Choose case</strong>
                    <small>{allCases?.length || 0} available</small>
                </header>
                <input
                    type="search"
                    value={caseSwitchSearch}
                    onChange={e => setCaseSwitchSearch(e.target.value)}
                    placeholder="Search cases..."
                    aria-label="Search cases"
                />
                <div className="cases-switcher-list">
                    {switcherCases.map(c => (
                        <button
                            key={c.id}
                            type="button"
                            className={activeCase?.id === c.id ? 'active' : ''}
                            data-case-action="case-switch"
                            onClick={() => selectCase(c.id)}
                            disabled={running}
                        >
                            <CaseArt src={c.image} alt="" kind={c.type || c.category || c.name} category={c.category} />
                            <span>
                                <strong>{c.name}</strong>
                                <em>{c.items.length} items · Base EV {formatCredits(c.evGc || 0)}</em>
                            </span>
                            <b>{formatCredits(c.openPriceGc || 0)}</b>
                        </button>
                    ))}
                </div>
            </section>

            <section className="cases-control-card cases-side-stats">
                <header>
                    <strong>Session</strong>
                    <button type="button" onClick={() => setView('pokedex')}>
                        Inventory
                    </button>
                </header>
                <div className="cases-session-stats">
                    <span><small>Opened</small><strong>{caseUxStats.opened}</strong></span>
                    <span><small>Spent</small><strong>{formatCredits(caseUxStats.spent)}</strong></span>
                    <span className={caseUxStats.profit >= 0 ? 'pos' : 'neg'}><small>Profit/Loss</small><strong>{caseUxStats.profit >= 0 ? '+' : ''}{formatCredits(caseUxStats.profit)}</strong></span>
                    <span><small>Return</small><strong>{caseUxStats.spent > 0 ? `${caseUxStats.returnPct.toFixed(1)}%` : '—'}</strong></span>
                </div>
                <div className="cases-best-opened">
                    <strong>Best opened</strong>
                    {caseUxStats.best.length === 0 ? <em>No opens yet</em> : caseUxStats.best.map((drop, index) => (
                        <span key={`${drop.dropId || drop.key}-${index}`} style={{ '--rarity': drop.color }}>
                            <b>#{index + 1}</b>
                            <CaseArt src={drop.image} alt="" kind={drop.name} rarity={drop.rarity} />
                            <small>{drop.name}</small>
                            <strong>{formatCredits(drop.valueGc || 0)}</strong>
                        </span>
                    ))}
                </div>
                <div className="cases-distribution" aria-label="Rarity distribution">
                    <strong>Rarity</strong>
                    {caseUxStats.rarityRows.map(row => (
                        <span key={row.label}>
                            <small>{row.label}</small>
                            <i><b style={{ width: `${Math.min(100, row.pct)}%` }} /></i>
                            <em>{row.count}</em>
                        </span>
                    ))}
                </div>
                <div className="cases-wear-strip">
                    {caseUxStats.wearRows.map(row => <b key={row.label}>{row.label} {row.pct.toFixed(0)}%</b>)}
                </div>
                <div className="cases-recent-mini">
                    <strong>Recent</strong>
                    {caseUxStats.recent.length === 0 ? <em>No recent opens</em> : caseUxStats.recent.map((drop, index) => (
                        <span key={`${drop.dropId || drop.key}-recent-${index}`} style={{ '--rarity': drop.color }}>
                            <small>{drop.statTrak && 'ST™ '}{drop.name}</small>
                            <b>{formatCredits(drop.valueGc || 0)}</b>
                        </span>
                    ))}
                </div>
                <div className="cases-inventory-mini">
                    <span>
                        <small>Inventory</small>
                        <strong>{collection.summary.activeDrops}</strong>
                    </span>
                    <span>
                        <small>Favorites</small>
                        <strong>{collection.summary.favoriteDrops}</strong>
                    </span>
                    <button type="button" onClick={() => setInventoryShowArchived(v => !v)}>
                        {inventoryShowArchived ? 'Hide archive' : 'Show archive'}
                    </button>
                </div>
            </section>
        </aside>
    )
}

export default function CasesGame() {
    const definition = findGameDefinition('cases') || { name: 'Cases', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('cases')
    const { haptics: hapticsEnabled, sfx: sfxEnabled = true } = useSettings()
    const session = useGameSession('cases')
    const preloader = useOriginalsPreloader('cases')
    const csCatalog = useCsCollection()
    const collection = useCaseCollection({ catalogTotal: csCatalog.catalog?.totalSkins || 0 })
    const [searchParams, setSearchParams] = useSearchParams()

    const { cases: allCases, status: manifestStatus, retry: retryManifest } = useCasesManifest()
    const [category, setCategory] = useState('popular')
    const [caseId, setCaseId] = useState(null)
    const [rows, setRows] = useState(1)
    const [running, setRunning] = useState(false)
    const [tracks, setTracks] = useState([]) // [[item, item, ...], ...]
    const [trackOffsets, setTrackOffsets] = useState([])
    const [results, setResults] = useState([]) // resolved drops list (with wear/statTrak)
    const [casePhase, setCasePhase] = useState('idle') // idle | arming | lid | spin | slowdown | land | reveal | settled
    const [settling, setSettling] = useState(false) // C2: reel easing back from overshoot
    const [tickFlash, setTickFlash] = useState(false)
    const [nearMiss, setNearMiss] = useState(false) // C3: rare tile teased adjacent to target
    const [settledRows, setSettledRows] = useState([]) // C5: per-row staggered settle flags (×10)
    const [finaleRow, setFinaleRow] = useState(-1) // C5: best-drop row index for finale pulse
    const [quickOpen, setQuickOpen] = useState(false)
    const [autoOpen, setAutoOpen] = useState(false)
    const [autoPanelOpen, setAutoPanelOpen] = useState(false)
    const [autoPreset, setAutoPreset] = useState('10')
    const [autoSpeed, setAutoSpeed] = useState('normal')
    const [autoStopProfit, setAutoStopProfit] = useState('')
    const [autoStopLoss, setAutoStopLoss] = useState('')
    const [autoStopRare, setAutoStopRare] = useState(true)
    const [autoRoundsLeft, setAutoRoundsLeft] = useState(0)
    const [autoRollArmed, setAutoRollArmed] = useState(false) // P4: long-press auto-roll armed
    const [isHolding, setIsHolding] = useState(false) // P4: hold-progress animation active
    const [autoSessionProfit, setAutoSessionProfit] = useState(0)
    const [celebrationDrop, setCelebrationDrop] = useState(null)
    const [shakeKey, setShakeKey] = useState(0) // B1: increment to re-trigger screen shake on Contraband
    const [settlementSummary, setSettlementSummary] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [view, setView] = useState('open') // 'open' | 'history' | 'pokedex' (Collection UI)
    // Wave 41: filter to also show locked silhouettes from the full catalog.
    const [showLocked] = useState(true)
    const [historyFilter, setHistoryFilter] = useState('')
    // The inventory and locked catalog share a rarity chip; history has its own.
    const [historyRarityFilter, setHistoryRarityFilter] = useState('all')
    const [caseGridSearch, setCaseGridSearch] = useState('')
    const [browserCollapsed, setBrowserCollapsed] = useState(false)
    const [caseSwitchSearch, setCaseSwitchSearch] = useState('')
    const [inventoryFilter, setInventoryFilter] = useState('')
    const [inventorySort, setInventorySort] = useState('latest')
    const [inventoryRarity, setInventoryRarity] = useState('all')
    const [inventoryWear, setInventoryWear] = useState('all')
    const [inventoryFavoritesOnly, setInventoryFavoritesOnly] = useState(false)
    const [inventoryShowArchived, setInventoryShowArchived] = useState(false)
    const [inventoryPage, setInventoryPage] = useState(1)
    const [tradeUpOpen, setTradeUpOpen] = useState(false)
    const [priceOverrides, setPriceOverrides] = useState({})
    const [fairnessKey, setFairnessKey] = useState(0)
    const reelPhysicsRef = useRef({ frame: null, token: 0 })
    // Compatibility pool for older teardown probes. Live ticks are frame-driven,
    // while any legacy timer handles still drain during cleanup.
    const tickRef = useRef({ ids: [], landId: null })
    const tickFlashRef = useRef(null)
    const revealTimersRef = useRef([])
    const autoTimerRef = useRef(null)
    const autoRollTimerRef = useRef(null) // P4: long-press auto-roll
    const pendingRoundRef = useRef(null)
    const recoveredOnMountRef = useRef(false)
    const settledRowsRef = useRef([])
    const geometryRoundRef = useRef(null)
    const celebrationTimerRef = useRef(null)
    const resultsPanelRef = useRef(null)
    const reelAreaRef = useRef(null)
    const stageRef = useRef(null)
    const manifestFocusRef = useRef(null)
    const manifestRetriedRef = useRef(false)
    const openButtonRef = useRef(null)
    const mobileOpenButtonRef = useRef(null)
    const initialCaseIdRef = useRef(searchParams.get('caseId'))
    const [dockPortal, setDockPortal] = useState(null)
    // Clear the old reel and result together when case or quantity changes.
    const clearStaleResult = useCallback(() => {
        if (celebrationTimerRef.current) {
            window.clearTimeout(celebrationTimerRef.current)
            celebrationTimerRef.current = null
        }
        geometryRoundRef.current = null
        settledRowsRef.current = []
        setTracks([])
        setTrackOffsets([])
        setSettledRows([])
        setFinaleRow(-1)
        setSettling(false)
        setCasePhase('idle')
        setResults([])
        setSettlementSummary(null)
        setCelebrationDrop(null)
        setToast(null)
    }, [])
    useEffect(() => { setDockPortal(document.body) }, [])
    const casesBgmMode = celebrationDrop ? 'bonus' : 'idle'
    useGameBgm('cases', casesBgmMode)

    useEffect(() => {
        if (!celebrationDrop) return undefined
        const isRareSpecial = Boolean(celebrationDrop.isRare)
            || /(?:knife|glove|karambit|bayonet|butterfly|huntsman|talon|dagger|bowie)/i.test(celebrationDrop.name || '')
        const isCovert = celebrationDrop.rarity === 'Covert'
        if (!isRareSpecial && !isCovert) return undefined
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') return undefined
        const colors = isRareSpecial
            ? ['#ffd166', '#fff3b0', '#f5a623', '#fff8dc']
            : ['#ef4444', '#ff6b6b', '#b91c1c', '#fecaca']
        const rarityScale = celebrationDrop.rarity === 'Contraband' || celebrationDrop.rarity === '★'
            ? 1.35
            : isRareSpecial ? 1.15 : 0.9
        const timer = window.setTimeout(() => {
            confetti({
                particleCount: Math.round((isRareSpecial ? 92 : 64) * rarityScale),
                spread: Math.round((isRareSpecial ? 74 : 62) * rarityScale),
                startVelocity: Math.round((isRareSpecial ? 34 : 28) * rarityScale),
                origin: { x: 0.5, y: 0.46 },
                colors,
                ticks: 180,
                scalar: (isRareSpecial ? 0.9 : 0.82) * rarityScale,
                disableForReducedMotion: true,
            })
        }, 40)
        return () => window.clearTimeout(timer)
    }, [celebrationDrop])

    useEffect(() => {
        if (view === 'pokedex') csCatalog.load()
    }, [view, csCatalog.load])

    useEffect(() => {
        if (!allCases) return
        const requestedCaseId = initialCaseIdRef.current
        const first = allCases.find(c => c.id === requestedCaseId) || filterCasesByCategory(allCases, 'popular')[0] || allCases[0]
        if (first && first.id !== caseId && !running) { setCaseId(first.id); clearStaleResult() }
    }, [allCases])

    useEffect(() => {
        if (!allCases?.length) return
        // QA041: a round in flight owns the selected case until it settles.
        // Switching mid-spin would leave finishPendingRound attributing the old
        // round's picks to the newly selected case. Same guard as selectCase and
        // selectCategory; the queued caseId is applied once the round ends, because
        // searchParams is unchanged and this effect re-runs on `running`.
        if (running) return
        const requestedCaseId = searchParams.get('caseId')
        if (requestedCaseId && requestedCaseId !== caseId && allCases.some(c => c.id === requestedCaseId)) {
            setCaseId(requestedCaseId)
            clearStaleResult()
        }
    }, [allCases, caseId, searchParams, running])

    // Price hydration is deliberately non-blocking. Manifest/EV prices remain
    // the instant local source of truth while an optional proxy annotates any
    // matching catalog item with a market quote when one is available.
    useEffect(() => {
        if (!allCases?.length) return undefined
        let cancelled = false
        Promise.resolve().then(() => fetch('/api/cases/prices'))
            .then(response => response?.ok ? response.json() : null)
            .then(payload => {
                if (cancelled) return
                const items = payload?.items && typeof payload.items === 'object' ? payload.items : {}
                setPriceOverrides(items)
            })
            .catch(() => {})
        return () => { cancelled = true }
    }, [allCases])

    const pricedCases = useMemo(() => {
        const quotes = priceOverrides && typeof priceOverrides === 'object' ? priceOverrides : {}
        return (allCases || []).map(caseData => ({
            ...caseData,
            items: (caseData.items || []).map(item => {
                const quote = quotes[item.id] || quotes[item.skinId] || quotes[item.name]
                return quote ? { ...item, marketPriceUsd: Number(quote.marketPriceUsd ?? quote.price ?? quote.value) || 0 } : item
            }),
        }))
    }, [allCases, priceOverrides])

    const categoryCases = useMemo(
        () => filterCasesForBrowser(pricedCases || [], category, caseGridSearch),
        [pricedCases, category, caseGridSearch],
    )

    const activeCase = useMemo(() => (pricedCases || []).find(c => c.id === caseId) || categoryCases[0], [pricedCases, caseId, categoryCases])
    const casesReady = manifestStatus === 'ready' && Boolean(activeCase) && preloader.ready
    const visibleSidebarCases = useMemo(() => {
        const query = caseSwitchSearch.trim().toLowerCase()
        return (pricedCases || [])
            .filter(c => !query || c.name.toLowerCase().includes(query) || (c.type || '').toLowerCase().includes(query))
            .slice(0, 8)
    }, [pricedCases, caseSwitchSearch])
    const preloadedCaseImagesRef = useRef(new Set())
    useEffect(() => {
        if (!activeCase && visibleSidebarCases.length === 0) return undefined
        const sources = new Set()
        for (const item of activeCase?.items || []) {
            if (item?.image) sources.add(item.image)
        }
        for (const caseData of visibleSidebarCases) {
            if (caseData?.image) sources.add(caseData.image)
        }
        const ImageCtor = typeof globalThis.Image === 'function' ? globalThis.Image : null
        if (!ImageCtor) return undefined
        const images = []
        for (const source of sources) {
            const requestSource = getCaseArtPreloadSource(source)
            if (!requestSource || preloadedCaseImagesRef.current.has(requestSource)) continue
            preloadedCaseImagesRef.current.add(requestSource)
            const image = new ImageCtor()
            image.decoding = 'async'
            image.loading = 'eager'
            image.src = requestSource
            images.push(image)
        }
        return () => {
            // Keep the browser cache warm, while releasing references as soon as
            // the selected case changes so a long browsing session stays small.
            images.length = 0
        }
    }, [activeCase, visibleSidebarCases])
    useEffect(() => {
        const priorFocus = manifestFocusRef.current
        if (!casesReady || !priorFocus) return
        manifestFocusRef.current = null
        if (priorFocus.isConnected) return
        if (document.activeElement && document.activeElement !== document.body) return
        const mobileOpen = mobileOpenButtonRef.current
        const open = mobileOpen?.getClientRects().length ? mobileOpen : openButtonRef.current
        open?.focus()
    }, [casesReady])
    const casePrice = activeCase ? Math.max(1, roundGc(activeCase.openPriceGc, 1)) : 5
    const totalStake = roundGc(casePrice * rows, casePrice)

    const machine = useRoundMachine({})
    useLayoutEffect(() => {
        if (view !== 'open' || !tracks.length || !stageRef.current) return undefined
        const align = () => {
            const round = geometryRoundRef.current
            if (!round) return
            const { tilePx, gapPx } = getCaseReelMetrics(stageRef.current)
            // QA039: one formula for the resting offset. This path (resize /
            // ResizeObserver) and the land timer both write `round.offsets`, so a
            // second hand-rolled copy would silently stop the winner under the
            // pointer as soon as either copy changed.
            round.entries.forEach((entry, index) => {
                round.offsets[index] = finalPrizeOffset(entry.jitter, entry.targetIndex, tilePx, gapPx)
            })
            if (casePhase === 'land' && pendingRoundRef.current?.rows === 10) {
                const settledSet = new Set(settledRowsRef.current)
                if (settledSet.size > 0) {
                    setTrackOffsets(prev => (Array.isArray(prev)
                        ? prev.map((value, idx) => (settledSet.has(idx) ? round.offsets[idx] : value))
                        : [...round.offsets]))
                }
            } else if (!pendingRoundRef.current || ['land', 'reveal', 'settled'].includes(casePhase)) {
                setTrackOffsets([...round.offsets])
            }
        }
        align()
        window.addEventListener?.('resize', align)
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(align)
        observer?.observe(stageRef.current)
        return () => { observer?.disconnect(); window.removeEventListener?.('resize', align) }
    }, [tracks, casePhase, view])

    const cancelReelPhysics = useCallback(() => {
        reelPhysicsRef.current.token += 1
        if (reelPhysicsRef.current.frame !== null) {
            window.cancelAnimationFrame?.(reelPhysicsRef.current.frame)
            reelPhysicsRef.current.frame = null
        }
    }, [])

    const clearRevealTimers = useCallback(() => {
        revealTimersRef.current.forEach(id => window.clearTimeout(id))
        revealTimersRef.current = []
        tickRef.current.ids.forEach(id => window.clearTimeout(id))
        if (tickRef.current.landId) window.clearTimeout(tickRef.current.landId)
        tickRef.current = { ids: [], landId: null }
        cancelReelPhysics()
        if (tickFlashRef.current) window.clearTimeout(tickFlashRef.current)
        tickFlashRef.current = null
    }, [cancelReelPhysics])

    const queueRevealTimer = useCallback((fn, ms) => {
        const id = window.setTimeout(fn, ms)
        revealTimersRef.current.push(id)
        return id
    }, [])

    // QA040: leaving mid-reveal must not abandon an accepted round. `performPlay`
    // debits the stake before `pendingRoundRef` is set, and only the reveal timers
    // reach the settlement, so draining them alone debits the stake and drops the
    // return. The picks are frozen at debit time, so this pays a return already
    // won rather than choosing a payout. Accounting only: no timers, no state.
    const settleOnUnmountRef = useRef(null)

    useEffect(() => {
        settleOnUnmountRef.current = () => {
            const pending = pendingRoundRef.current
            if (!pending) return
            pendingRoundRef.current = null
            applyCaseAccounting(pending, { addWinnings, collection, recordProgressCaseDrop, session, machine, skipped: true })
        }
    }, [addWinnings, collection, recordProgressCaseDrop, session, machine])

    useEffect(() => {
        if (recoveredOnMountRef.current) return
        recoveredOnMountRef.current = true
        const recovered = readPendingCaseRound()
        if (!recovered) return
        if (hasSettledCaseRound(recovered.id)) {
            clearPendingCaseRound(recovered.id)
            return
        }
        applyCaseAccounting(recovered, { addWinnings, collection, recordProgressCaseDrop, session, machine, skipped: true })
    }, [addWinnings, collection, recordProgressCaseDrop, session, machine])

    useEffect(() => () => {
        clearRevealTimers()
        cancelHaptics()
        if (autoTimerRef.current) window.clearTimeout(autoTimerRef.current)
        if (celebrationTimerRef.current) window.clearTimeout(celebrationTimerRef.current)
        if (autoRollTimerRef.current) window.clearTimeout(autoRollTimerRef.current)
        settleOnUnmountRef.current?.()
    }, [clearRevealTimers])

    // Bring the spinning reel into view once it renders so mobile players see
    // the animation instead of it firing far below the case browser. The reel
    // area is empty (display:none) until tracks mount, so we key on tracks.
    useScrollActionIntoView(reelAreaRef, tracks.length > 0, [tracks.length])

    const animateReelPhysics = useCallback(({
        fromOffsets,
        toOffsets,
        durationMs,
        tilePx,
        gapPx,
        phase = 'spin',
        onComplete,
    }) => {
        cancelReelPhysics()
        const token = reelPhysicsRef.current.token
        const start = typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now()
        const previousCenters = fromOffsets.map(offset => caseReelCenterIndex(offset, tilePx, gapPx))
        const requestFrame = callback => {
            if (typeof window.requestAnimationFrame === 'function') return window.requestAnimationFrame(callback)
            return window.setTimeout(() => callback(Date.now()), 16)
        }
        const tick = (progress) => {
            if (!sfxEnabled) return
            playSound('tick')
            setTickFlash(true)
            if (tickFlashRef.current) window.clearTimeout(tickFlashRef.current)
            tickFlashRef.current = window.setTimeout(() => setTickFlash(false), 90)
            if (progress > 0.55) haptic('tick', { enabled: hapticsEnabled })
        }
        const step = now => {
            if (reelPhysicsRef.current.token !== token) return
            const elapsed = Math.max(0, (Number(now) || Date.now()) - start)
            const progress = Math.min(1, elapsed / Math.max(1, durationMs))
            const eased = phase === 'settle' ? cubicOut(progress) : reelPhysicsEase(progress)
            const offsets = fromOffsets.map((from, index) => {
                const to = toOffsets[index] ?? from
                return from + (to - from) * eased
            })
            offsets.forEach((offset, rowIndex) => {
                const current = caseReelCenterIndex(offset, tilePx, gapPx)
                const previous = previousCenters[rowIndex]
                if (current > previous) {
                    for (let crossed = previous + 1; crossed <= current; crossed += 1) tick(progress)
                    previousCenters[rowIndex] = current
                } else if (current < previous) {
                    previousCenters[rowIndex] = current
                }
            })
            setTrackOffsets(offsets)
            if (progress >= 1) {
                reelPhysicsRef.current.frame = null
                setTrackOffsets([...toOffsets])
                if (phase === 'settle') {
                    sfx.play('land', { volume: 0.85 })
                    haptic('land', { enabled: hapticsEnabled })
                }
                onComplete?.()
                return
            }
            reelPhysicsRef.current.frame = requestFrame(step)
        }
        reelPhysicsRef.current.frame = requestFrame(step)
    }, [cancelReelPhysics, hapticsEnabled, playSound, sfx, sfxEnabled])

    const finishPendingRound = useCallback(({ skipped = false } = {}) => {
        const pending = pendingRoundRef.current
        // `applyCaseAccounting` claims the round, so a second settlement path
        // (unmount after a reveal, or vice versa) cannot pay twice.
        if (!pending) return
        clearRevealTimers()

        const { caseData, picks, resolve, tracks: pendingTracks, offsets: pendingOffsets, rows: roundRows } = pending
        setTracks(pendingTracks)
        setTrackOffsets(pendingOffsets)
        setCasePhase('reveal')

        // Accounting only. This block must stay free of timers, audio, haptics and
        // state setters: teardown calls it too, and cleanup that schedules new work
        // would keep a torn-down component alive.
        const settlement = applyCaseAccounting(pending, { addWinnings, collection, recordProgressCaseDrop, session, machine, skipped })
        // Already settled by another path (or unmounted mid-reveal): nothing owed.
        if (!settlement) return
        const { profit } = settlement
        setResults(picks)
        setSettlementSummary(settlement)
        setFairnessKey(key => key + 1)
        // Drops were recorded by `applyCaseAccounting`, so recording them here
        // again would double-count inventory and progress.
        const won = profit > 0
        const headlineMult = picks.reduce((m, p) => Math.max(m, p.multiplier || 0), 0)
        const rare = picks.some(p => RARE_TIERS.has(p.rarity) || p.statTrak)
        if (autoOpen) {
            const nextProfit = roundSignedGc(autoSessionProfit + profit, 0)
            const nextLeft = autoRoundsLeft === Infinity ? Infinity : Math.max(0, Number(autoRoundsLeft || 0) - 1)
            const profitLimit = Number(autoStopProfit)
            const lossLimit = Number(autoStopLoss)
            const hitProfitStop = Number.isFinite(profitLimit) && profitLimit > 0 && nextProfit >= profitLimit
            const hitLossStop = Number.isFinite(lossLimit) && lossLimit > 0 && nextProfit <= -lossLimit
            const hitRareStop = autoStopRare && rare
            setAutoSessionProfit(nextProfit)
            setAutoRoundsLeft(nextLeft)
            if (nextLeft === 0 || hitProfitStop || hitLossStop || hitRareStop) {
                setAutoOpen(false)
            }
        }
        const celebrate = pickCelebrationDrop(picks)
        setCelebrationDrop(celebrate)
        // B1: re-trigger screen-shake CSS animation on every Contraband reveal
        if (celebrate && (celebrate.rarity === 'Contraband' || celebrate.rarity === '★')) {
            setShakeKey(k => k + 1)
        }
        // C5: in a bulk open, flag the single highest-value row so the grid can
        // give it a finale pulse once everything has settled.
        if (roundRows > 1 && picks.length > 1) {
            let bestRow = 0
            for (let i = 1; i < picks.length; i += 1) {
                if ((Number(picks[i]?.valueGc) || 0) > (Number(picks[bestRow]?.valueGc) || 0)) bestRow = i
            }
            setFinaleRow(bestRow)
        } else {
            setFinaleRow(-1)
        }
        if (celebrationTimerRef.current) window.clearTimeout(celebrationTimerRef.current)
        if (celebrate) {
            celebrationTimerRef.current = window.setTimeout(() => setCelebrationDrop(null), 2600)
        }
        setToast({
            kind: won ? 'win' : 'lose',
            multiplier: won ? headlineMult : null,
            amount: profit,
            message: picks.map(p => `${p.statTrak ? 'StatTrak™ ' : ''}${p.name}`).join(', ').slice(0, 80),
        })
        if (skipped) sfx.play('land', { volume: 0.72 })
        sfx.play('reveal', { volume: 0.9 })
        // Wave 2: rarity stinger dispatch — collapse the batch to the highest-rarity
// stinger (so a ×10 bulk open with one Covert + nine Mil-Spec plays the
// Covert stinger once, not all 10 sounds layered). Cooldown-gated at 200 ms
// to avoid overlaps when the user re-triggers within the same frame.
        const rarityRole = pickHighestRarityRole(picks)
        if (rarityRole && shouldPlayRarityStinger(sfxEnabled)) {
            sfx.play(rarityRole, { volume: 1 })
        }
        if (rare) sfx.play('rare', { volume: 1 })
        // C7: tactile reward on the result. Rare/celebration drop gets the longer
        // 'rare' buzz (forced past the throttle since it's a single moment); a
        // plain win gets a short pulse. Reduce-motion / setting-off no-ops.
        if (celebrate || rare) haptic('rare', { enabled: hapticsEnabled, force: true })
        else if (won) haptic('win', { enabled: hapticsEnabled, force: true })
        // P4: stronger vibration on Contraband / ★ tier drops
        const isTopTier = picks.some(p => p.rarity === 'Contraband' || p.rarity === '★')
        if (isTopTier) haptic(80, { enabled: hapticsEnabled, force: true })
        // Wave 31: extra fanfare variants for special results.
        const knifeOrGloves = picks.some(p => /knife|gloves|bayonet|karambit|huntsman|talon/i.test(p.name || ''))
        if (knifeOrGloves) sfx.play('knife', { volume: 1 })
        if (picks.some(p => p.statTrak)) sfx.play('stattrak', { volume: 0.85 })
        if (picks.some(p => p.souvenir)) sfx.play('souvenir', { volume: 0.85 })
        if (won && headlineMult >= 12) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: headlineMult })
        } else {
            playSound(won ? 'win' : 'loss')
        }
        sfx.play(won ? 'win' : 'lose')
        // History and round-finish are data writes rather than presentation, so
        // they live in `applyCaseAccounting` where teardown can reach them too.
        showToast(won ? 'win' : 'loss', `${caseData.name} ${won ? 'win' : 'miss'}`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
        setRunning(false)
        setCasePhase('settled')
        setNearMiss(false)
        pendingRoundRef.current = null
        const scrollId = window.setTimeout(() => {
            const reducedMotion = Boolean(
                window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
                || document.documentElement.classList.contains('gampo-reduce-motion'),
            )
            resultsPanelRef.current?.scrollIntoView({
                behavior: reducedMotion ? 'auto' : 'smooth',
                block: 'center',
            })
        }, 80)
        revealTimersRef.current.push(scrollId)
        resolve({ profit })
    }, [addWinnings, autoOpen, autoRoundsLeft, autoSessionProfit, autoStopLoss, autoStopProfit, autoStopRare, clearRevealTimers, collection, machine, playSound, session, showToast, sfx, hapticsEnabled])

    const skipCaseAnimation = useCallback(() => {
        if (!pendingRoundRef.current || pendingRoundRef.current.settled) return
        cancelHaptics()
        finishPendingRound({ skipped: true })
    }, [finishPendingRound])

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (running || !casesReady) { resolve({ profit: 0 }); return }
        const unitPrice = Math.max(1, roundGc(activeCase.openPriceGc || betAmount || 1, 1))
        const stake = roundGc(unitPrice * rows, unitPrice)
        if (!placeBet(stake, 'Cases')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(stake)}`)
            resolve({ profit: 0 })
            return
        }
        clearRevealTimers()
        if (celebrationTimerRef.current) window.clearTimeout(celebrationTimerRef.current)
        setLastBet(unitPrice)
        setToast(null)
        setCelebrationDrop(null)
        setSettlementSummary(null)
        setRunning(true)
        setResults([])
        setTracks([])
        setTrackOffsets([])
        setSettling(false)
        setNearMiss(false)
        setTickFlash(false)
        setSettledRows([])
        setFinaleRow(-1)
        setCasePhase('arming')
        // C-P1-2: opening also commits to the reel-first stage. Collapse the
        // browser (the auto-selected first case never fires selectCase).
        setBrowserCollapsed(true)
        playSound('click')
        sfx.play('open', { volume: 0.65 })
        sfx.play('click')
        setView('open')

        const { tilePx, gapPx } = getCaseReelMetrics(stageRef.current)
        const round = createCaseOpeningRound({
            caseData: activeCase,
            rows,
            stake,
            unitPrice,
            targetIndex: CASE_PRIZE_INDEX,
            tilePx,
            gapPx,
        })
        geometryRoundRef.current = round
        const picks = round.outcomes
        const newTracks = round.tracks
        const finalOffsets = round.offsets
        const roundNearMiss = Boolean(round.nearMiss)
        const roundId = crypto.randomUUID()
        settledRowsRef.current = []
        writePendingCaseRound({
            id: roundId,
            caseData: { id: activeCase.id, name: activeCase.name, openPriceGc: activeCase.openPriceGc },
            rows,
            stake,
            picks,
            createdAt: Date.now(),
        })
        pendingRoundRef.current = {
            id: roundId,
            caseData: activeCase,
            entries: round.entries,
            offsets: finalOffsets,
            picks,
            resolve,
            rows,
            settled: false,
            stake,
            tracks: newTracks,
        }

        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { stake, rows, caseId: activeCase.id }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { stake, rows }, at: 0 },
        ], { autoFinish: false })

        const reducedMotion = Boolean(
            window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
            || document.documentElement.classList.contains('gampo-reduce-motion'),
        )
        const revealMs = reducedMotion ? 160 : quickOpen ? 1320 : CASE_REVEAL_MS
        const lidMs = reducedMotion ? 24 : CASE_LID_LIFT_MS
        const sweepLeadMs = Math.min(CASE_LIGHT_SWEEP_LEAD_MS, Math.max(280, revealMs * 0.38))
        const zoomLeadMs = Math.min(CASE_PRIZE_ZOOM_LEAD_MS, Math.max(140, revealMs * 0.2))

        queueRevealTimer(() => {
            if (!pendingRoundRef.current || pendingRoundRef.current.settled) return
            setCasePhase('lid')
            sfx.play('lid', { volume: 0.78 })
        }, reducedMotion ? 0 : 90)

        queueRevealTimer(() => {
            if (!pendingRoundRef.current || pendingRoundRef.current.settled) return
            setCasePhase('spin')
            setTracks(newTracks)
            const startOffsets = newTracks.map(() => getCaseReelStartOffset(tilePx, gapPx))
            setTrackOffsets(startOffsets)
            sfx.play('multispin', { volume: rows >= 3 ? 0.62 : 0.36 })
            queueRevealTimer(() => {
                if (!pendingRoundRef.current || pendingRoundRef.current.settled) return
                // C2: aim PAST the resting offset (further negative) so the reel
                // carries momentum. Reduced-motion lands flat on the final offset.
                setSettling(false)
                const overshootOffsets = finalOffsets.map(o => o - CASE_REEL_OVERSHOOT_PX)
                if (reducedMotion) {
                    setTrackOffsets(finalOffsets)
                } else {
                    animateReelPhysics({
                        fromOffsets: startOffsets,
                        toOffsets: overshootOffsets,
                        durationMs: Math.max(120, revealMs - sweepLeadMs - 32),
                        tilePx,
                        gapPx,
                    })
                }
            }, 32)
        }, lidMs)

        queueRevealTimer(() => {
            if (!pendingRoundRef.current || pendingRoundRef.current.settled) return
            setCasePhase('slowdown')
            // C3: when a rare tile is teased adjacent to the target, drive the
            // slowdown heartbeat (CSS, scoped to .case-near-miss) + a gentle
            // tactile pulse. Reduced-motion suppresses both (motion + vibration).
            if (roundNearMiss && !reducedMotion) {
                setNearMiss(true)
                haptic('select', { enabled: hapticsEnabled })
            }
        }, lidMs + Math.max(90, revealMs * 0.58))

        queueRevealTimer(() => {
            if (!pendingRoundRef.current || pendingRoundRef.current.settled) return
            setCasePhase('land')
            // C3: stop the near-miss heartbeat the moment the reel locks.
            setNearMiss(false)
            // C2: ease back from the overshoot to the exact resting offset.
            if (!reducedMotion) {
                setSettling(true)
                const overshootOffsets = finalOffsets.map(o => o - CASE_REEL_OVERSHOOT_PX)
                animateReelPhysics({
                    fromOffsets: overshootOffsets,
                    toOffsets: finalOffsets,
                    durationMs: 360,
                    tilePx,
                    gapPx,
                    phase: 'settle',
                    onComplete: () => setSettling(false),
                })
                // C5: in a ×10 bulk open, settle the rows in a staggered wave so
                // the grid resolves like a cascade. Other layouts settle at once.
                if (rows === 10) {
                    finalOffsets.forEach((_, ri) => {
                        queueRevealTimer(() => {
                            if (!pendingRoundRef.current || pendingRoundRef.current.settled) return
                            if (!settledRowsRef.current.includes(ri)) settledRowsRef.current = [...settledRowsRef.current, ri]
                            setSettledRows(prev => (prev.includes(ri) ? prev : [...prev, ri]))
                        }, ri * CASE_MULTI_SETTLE_STAGGER_MS)
                    })
                }
            } else {
                const liveOffsets = geometryRoundRef.current?.offsets ? [...geometryRoundRef.current.offsets] : finalOffsets
                settledRowsRef.current = liveOffsets.map((_, ri) => ri)
                setTrackOffsets(liveOffsets)
                setSettledRows(settledRowsRef.current)
            }
        }, lidMs + Math.max(80, revealMs - sweepLeadMs))

        queueRevealTimer(() => {
            if (!pendingRoundRef.current || pendingRoundRef.current.settled) return
            setCasePhase('reveal')
        }, lidMs + Math.max(100, revealMs - zoomLeadMs))

        queueRevealTimer(() => {
            finishPendingRound()
        }, lidMs + revealMs + CASE_SETTLE_PAD_MS)
    })

    useEffect(() => {
        if (autoTimerRef.current) {
            window.clearTimeout(autoTimerRef.current)
            autoTimerRef.current = null
        }
        if (!autoOpen || running || !casesReady) return undefined
        if (casePhase !== 'idle' && casePhase !== 'settled') return undefined
        if (autoRoundsLeft !== Infinity && Number(autoRoundsLeft || 0) <= 0) {
            setAutoOpen(false)
            return undefined
        }
        if (balance < totalStake) {
            setAutoOpen(false)
            showToast('error', 'Auto stopped', `Need ${formatCredits(totalStake)}`)
            return undefined
        }
        const delay = autoSpeed === 'turbo' || quickOpen ? 360 : autoSpeed === 'slow' ? 1200 : 760
        autoTimerRef.current = window.setTimeout(() => {
            autoTimerRef.current = null
            performPlay({ betAmount: casePrice })
        }, delay)
        return () => {
            if (autoTimerRef.current) {
                window.clearTimeout(autoTimerRef.current)
                autoTimerRef.current = null
            }
        }
    }, [activeCase, autoOpen, autoRoundsLeft, autoSpeed, balance, casePhase, casePrice, casesReady, quickOpen, running, showToast, totalStake])

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)
    const stageLoading = !casesReady
    const manifestLoadingNode = (
        <div
            className="cases-manifest-status"
            role="status"
            aria-live="polite"
            aria-busy={manifestStatus === 'loading' || undefined}
            onFocusCapture={event => { manifestFocusRef.current = event.target }}
            onBlurCapture={event => {
                if (!event.currentTarget.contains(event.relatedTarget) && (event.relatedTarget || !event.target.disabled)) manifestFocusRef.current = null
            }}
        >
            <p>{manifestStatus === 'error' ? 'Cases are unavailable. Try again.' : manifestStatus === 'loading' ? 'Loading cases…' : 'Loading stage…'}</p>
            {(manifestStatus === 'error' || manifestRetriedRef.current) && (
                <button
                    type="button"
                    className="cases-manifest-retry"
                    aria-label="Retry loading cases"
                    disabled={manifestStatus !== 'error'}
                    onClick={() => {
                        manifestRetriedRef.current = true
                        retryManifest()
                    }}
                >
                    Retry
                </button>
            )}
        </div>
    )

    const caseUxStats = useMemo(
        () => getCaseSessionStats(collection.drops || [], session.history),
        [collection.drops, session.history],
    )
    const filteredDrops = useMemo(
        () => filterHistoryDrops(collection.drops, historyFilter, historyRarityFilter),
        [collection.drops, historyFilter, historyRarityFilter],
    )
    const lockedSkins = useMemo(
        () => showLocked && csCatalog.loaded
            ? getLockedPokedexSkins(csCatalog.catalog.skins || {}, collection.pokedex, inventoryRarity)
            : [],
        [showLocked, csCatalog.loaded, csCatalog.catalog, collection.pokedex, inventoryRarity],
    )
    const collectionTotalSkins = csCatalog.loaded ? csCatalog.catalog.totalSkins : collection.summary.uniqueVariants
    const collectionLockedCount = Math.max(0, (collectionTotalSkins || 0) - collection.summary.uniqueVariants)
    const inventoryFilters = useMemo(() => ({
        search: inventoryFilter,
        sort: inventorySort,
        rarity: inventoryRarity,
        wear: inventoryWear,
        favoritesOnly: inventoryFavoritesOnly,
        showArchived: inventoryShowArchived,
    }), [inventoryFilter, inventorySort, inventoryRarity, inventoryWear, inventoryFavoritesOnly, inventoryShowArchived])
    const inventoryFilterRows = useMemo(() => getInventoryFilterRows(collection.drops || []), [collection.drops])
    const inventoryDrops = useMemo(
        () => selectInventoryDrops(collection.drops || [], inventoryFilters),
        [collection.drops, inventoryFilters],
    )
    const inventoryPageData = useMemo(() => getInventoryPage(inventoryDrops, inventoryPage), [inventoryDrops, inventoryPage])
    const tradeUpCatalogItems = useMemo(
        () => Object.values(csCatalog.catalog?.skins || {}),
        [csCatalog.catalog],
    )

    const completeTradeUp = useCallback((outcome) => {
        recordProgressCaseDrop(outcome)
        setTradeUpOpen(false)
        playSound('win')
        sfx.play('reveal', { volume: 0.82 })
        showToast('win', 'Trade-up crafted', `${outcome.name} · ${outcome.wearShort} · float ${Number(outcome.float).toFixed(3)}`)
    }, [playSound, recordProgressCaseDrop, sfx, showToast])

    useEffect(() => {
        setInventoryPage(1)
    }, [inventoryFavoritesOnly, inventoryFilter, inventoryRarity, inventoryShowArchived, inventorySort, inventoryWear])

    const categoryStats = useMemo(() => caseCategoryStats(pricedCases || []), [pricedCases])
    const activeCategoryMeta = CASE_CATEGORIES.find(c => c.value === category) || CASE_CATEGORIES[0]
    const activeCategoryStats = categoryStats[category] || { count: 0, minPriceGc: 0, maxPriceGc: 0, avgPriceGc: 0, band: 'Budget' }
    const reelPreviewRows = useMemo(() => getCaseReelPreview(activeCase), [activeCase])
    const dropOdds = useMemo(() => (activeCase ? caseDropOdds(activeCase) : []), [activeCase])

    // C-P2-3: lifetime open stats for the active case (opens, total wagered,
    // luckiest drop, net P/L). Read from the collection's per-case ledger so the
    // figures survive the 400-drop history cap.
    const activeCaseStats = useMemo(
        () => (activeCase ? collection.caseStats[activeCase.id] || null : null),
        [activeCase, collection.caseStats],
    )

    const educationMetrics = useMemo(() => caseDisclosure(activeCase, rows), [activeCase, rows])

    const selectCategory = useCallback((nextCategory) => {
        if (running || category === nextCategory) return
        sfx.play('click', { volume: 0.32 })
        setCategory(nextCategory)
        const first = filterCasesByCategory(allCases || [], nextCategory)[0]
        if (first) {
            setCaseId(first.id)
            clearStaleResult()
            setSearchParams(prev => {
                const next = new URLSearchParams(prev)
                next.set('caseId', first.id)
                return next
            }, { replace: true })
        }
    }, [allCases, category, running, setSearchParams, sfx, clearStaleResult])

    const selectRows = useCallback((nextRows) => {
        if (running || rows === nextRows) return
        sfx.play('click', { volume: 0.32 })
        setRows(nextRows)
        clearStaleResult()
    }, [rows, running, sfx, clearStaleResult])

    const selectCase = useCallback((nextCaseId) => {
        if (running || caseId === nextCaseId) return
        sfx.play('reveal', { volume: 0.24 })
        setCaseId(nextCaseId)
        clearStaleResult()
        // C-P1-2: once the player actively picks a case, collapse the browser so
        // the reel-first stage leads. The browser stays open until this first
        // explicit selection (or an open), and the toggle still reopens it.
        setBrowserCollapsed(true)
        setSearchParams(prev => {
            const next = new URLSearchParams(prev)
            next.set('caseId', nextCaseId)
            return next
        }, { replace: true })
    }, [caseId, running, setSearchParams, sfx, clearStaleResult])

    // P4: long-press the Open button to auto-roll until cancel
    const handleOpenMouseDown = useCallback(() => {
        if (running || !casesReady || balance < totalStake) return
        setIsHolding(true)
        const id = window.setTimeout(() => {
            if (!casesReady || balance < totalStake) { setIsHolding(false); return }
            const nextLeft = autoPreset === 'infinite' ? Infinity : Math.max(1, Number(autoPreset) || 10)
            setAutoRoundsLeft(nextLeft)
            setAutoSessionProfit(0)
            setAutoOpen(true)
            setAutoRollArmed(true)
            setIsHolding(false)
            sfx.play('click', { volume: 0.4 })
        }, 500)
        autoRollTimerRef.current = id
    }, [activeCase, autoPreset, balance, casesReady, running, sfx, totalStake])

    const handleOpenMouseUp = useCallback(() => {
        if (autoRollTimerRef.current) {
            window.clearTimeout(autoRollTimerRef.current)
            autoRollTimerRef.current = null
        }
        setIsHolding(false)
        if (!casesReady) return
        if (autoRollArmed) {
            // Short press: do a single open
            setAutoRollArmed(false)
            performPlay({ betAmount: casePrice })
        }
    }, [autoRollArmed, casePrice, casesReady, performPlay])

    const startCaseAuto = useCallback(() => {
        if (!casesReady || running || autoOpen) return
        const nextLeft = autoPreset === 'infinite' ? Infinity : Math.max(1, Number(autoPreset) || 10)
        setAutoRoundsLeft(nextLeft)
        setAutoSessionProfit(0)
        setAutoOpen(true)
        setAutoPanelOpen(false)
        sfx.play('click', { volume: 0.32 })
    }, [autoOpen, autoPreset, casesReady, running, sfx])

    const stopCaseAuto = useCallback(() => {
        if (autoTimerRef.current) {
            window.clearTimeout(autoTimerRef.current)
            autoTimerRef.current = null
        }
        setAutoOpen(false)
        setAutoRoundsLeft(0)
        setAutoRollArmed(false)
        setIsHolding(false)
        sfx.play('click', { volume: 0.28 })
    }, [sfx])

    const exportCaseInventory = useCallback(() => {
        try {
            const blob = new Blob([collection.exportInventory()], { type: 'application/json' })
            const url = URL.createObjectURL(blob)
            const link = document.createElement('a')
            link.href = url
            link.download = `gampo-cases-inventory-${new Date().toISOString().slice(0, 10)}.json`
            document.body.appendChild(link)
            link.click()
            link.remove()
            URL.revokeObjectURL(url)
            showToast('info', 'Inventory exported', 'Local JSON file created')
        } catch {
            showToast('error', 'Export failed', 'Could not create inventory file')
        }
    }, [collection, showToast])

    const importCaseInventory = useCallback((file) => {
        if (!file) return
        const reader = new FileReader()
        reader.onload = () => {
            try {
                const result = collection.importInventory(String(reader.result || ''))
                showToast('win', 'Inventory imported', `${result.drops} drops restored`)
            } catch (err) {
                showToast('error', 'Import failed', err?.message || 'Invalid inventory export')
            }
        }
        reader.readAsText(file)
    }, [collection, showToast])

    // C-P1-3: each view passes its own rarity state + setter so history and
    // inventory filter independently.
    const renderRarityFilter = (value, setValue) => (
        <>
            <select className="cases-rarity-select" value={value} onChange={e => { sfx.play('click', { volume: 0.24 }); setValue(e.target.value) }} aria-label="Rarity filter">
                {RARITY_FILTERS.map(option => (
                    <option key={option.value} value={option.value}>{option.selectLabel}</option>
                ))}
            </select>
            <div className="cases-rarity-buttons" role="group" aria-label="Rarity filter">
                {RARITY_FILTERS.map(option => (
                    <button
                        key={option.value}
                        type="button"
                        className={value === option.value ? 'active' : ''}
                        aria-pressed={value === option.value}
                        onClick={() => { sfx.play('click', { volume: 0.24 }); setValue(option.value) }}
                    >
                        {option.label}
                    </button>
                ))}
            </div>
        </>
    )

    const casesDefinition = useMemo(() => (
        educationMetrics
            ? { ...definition, rtp: educationMetrics.rtp, houseEdge: 1 - educationMetrics.rtp }
            : { ...definition, rtp: null, houseEdge: null }
    ), [definition, educationMetrics])

    return (
        <GameShell
            definition={casesDefinition}
            balance={balance}
            accent="#ffd166"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <CaseBetRail
                    activeCase={activeCase}
                    balance={balance}
                    casePrice={casePrice}
                    rows={rows}
                    totalStake={totalStake}
                />
            }
            aside={
                <CaseRightPanel
                    activeCase={activeCase}
                    casesReady={casesReady}
                    openButtonRef={openButtonRef}
                    allCases={pricedCases || []}
                    autoOpen={autoOpen}
                    autoPanelOpen={autoPanelOpen}
                    autoPreset={autoPreset}
                    autoRoundsLeft={autoRoundsLeft}
                    autoSessionProfit={autoSessionProfit}
                    autoSpeed={autoSpeed}
                    autoStopLoss={autoStopLoss}
                    autoStopProfit={autoStopProfit}
                    autoStopRare={autoStopRare}
                    balance={balance}
                    casePrice={casePrice}
                    caseSwitchSearch={caseSwitchSearch}
                    caseUxStats={caseUxStats}
                    collection={collection}
                    inventoryShowArchived={inventoryShowArchived}
                    isHolding={isHolding}
                    handleOpenMouseDown={handleOpenMouseDown}
                    handleOpenMouseUp={handleOpenMouseUp}
                    quickOpen={quickOpen}
                    results={results}
                    rows={rows}
                    running={running}
                    setAutoPanelOpen={setAutoPanelOpen}
                    setAutoPreset={setAutoPreset}
                    setAutoSpeed={setAutoSpeed}
                    setAutoStopLoss={setAutoStopLoss}
                    setAutoStopProfit={setAutoStopProfit}
                    setAutoStopRare={setAutoStopRare}
                    setCaseSwitchSearch={setCaseSwitchSearch}
                    setInventoryShowArchived={setInventoryShowArchived}
                    setQuickOpen={setQuickOpen}
                    setView={setView}
                    selectCase={selectCase}
                    selectRows={selectRows}
                    skipCaseAnimation={skipCaseAnimation}
                    startCaseAuto={startCaseAuto}
                    stopCaseAuto={stopCaseAuto}
                    performPlay={performPlay}
                    totalStake={totalStake}
                    view={view}
                />
            }
        >
            <CoreStageFrame minHeight={620} maxWidth={1080} loading={stageLoading} loadingNode={manifestLoadingNode} className="cases-stage-frame">
                <div
                    ref={stageRef}
                    className={`cases-stage case-phase-${casePhase}${running ? ' is-opening' : ''}${results.length > 0 ? ' has-result' : ''}${nearMiss ? ' case-near-miss' : ''}`}
                    style={{
                        '--case-spin-ms': `${quickOpen ? 1320 : CASE_REVEAL_MS}ms`,
                        '--case-tile-gap': `${CASE_TILE_GAP_PX}px`,
                        '--case-tile-px': `${CASE_TILE_PX}px`,
                    }}
                >
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />

                    <StreakGauge drops={(collection.drops || []).slice(0, 10)} />

                    {view === 'open' && (
                        <>
                            {activeCase && (
                                <section className="cases-selected-case" aria-label="Selected case">
                                    <CaseArt src={activeCase.image} alt="" kind={activeCase.type || activeCase.category || activeCase.name} category={activeCase.category} />
                                    <div className="cases-selected-copy">
                                        <span>{activeCase.categoryLabel || activeCase.type || 'Case'}</span>
                                        <strong>{activeCase.name}</strong>
                                        <em>{activeCase.items.length} possible drops · {activeCase.priceSource === 'csmarket' ? 'market median price' : 'EV-based price'}</em>
                                        <div className="cases-selected-metrics">
                                            <b>Base EV {formatCredits(activeCase.evGc || 0)}</b>
                                            <b>{activeCase.volatility?.label || casePriceBand(casePrice)}</b>
                                            <b>{casePriceBand(casePrice)}</b>
                                        </div>
                                    </div>
                                    <div className="cases-featured-drops" aria-label="Featured drops">
                                        {getFeaturedCaseDrops(activeCase).map(item => (
                                            <article key={item.id} className="cases-featured-drop" style={{ '--rarity': item.color || '#ffd166' }}>
                                                <CaseArt src={item.image} alt="" kind={item.name} rarity={item.rarity} />
                                                <div>
                                                    <span>{item.isRare ? 'Rare special' : (item.rarity || 'Drop')}</span>
                                                    <strong title={item.name}>{item.name}</strong>
                                                    {item.marketPriceUsd != null && item.marketPriceUsd > 0 && (
                                                        <small className="cases-market-price">Market ${Number(item.marketPriceUsd).toFixed(2)}</small>
                                                    )}
                                                </div>
                                                <b>{formatCredits(item.valueGc || item.multiplier || 0)}</b>
                                            </article>
                                        ))}
                                    </div>
                                    <aside>
                                        <span>Open price</span>
                                        <strong>{formatCredits(casePrice)}</strong>
                                        <em>{rows} row{rows > 1 ? 's' : ''} · {formatCredits(totalStake)}</em>
                                    </aside>
                                </section>
                            )}
                            {activeCase && activeCaseStats && activeCaseStats.opens > 0 && (
                                <section className="cases-this-case-stats" aria-label={`Your ${activeCase.name} stats`}>
                                    <header className="cases-this-case-head">
                                        <strong>This case</strong>
                                        <small>your lifetime opens</small>
                                    </header>
                                    <div className="cases-this-case-grid">
                                        <span><small>Opens</small><strong>{activeCaseStats.opens}</strong></span>
                                        <span><small>Wagered</small><strong>{formatCredits(activeCaseStats.totalWageredGc || 0)}</strong></span>
                                        <span className={(activeCaseStats.netGc || 0) >= 0 ? 'pos' : 'neg'}>
                                            <small>Net P/L</small>
                                            <strong>{(activeCaseStats.netGc || 0) >= 0 ? '+' : ''}{formatCredits(activeCaseStats.netGc || 0)}</strong>
                                        </span>
                                        <span>
                                            <small>Luckiest</small>
                                            <strong>{activeCaseStats.luckiest ? formatCredits(activeCaseStats.luckiest.valueGc || 0) : '—'}</strong>
                                        </span>
                                    </div>
                                    {activeCaseStats.luckiest && (
                                        <p className="cases-this-case-lucky" title={activeCaseStats.luckiest.name}>
                                            Best drop: {activeCaseStats.luckiest.statTrak ? 'StatTrak™ ' : ''}{activeCaseStats.luckiest.name}
                                            {activeCaseStats.luckiest.multiplier ? ` · ×${(activeCaseStats.luckiest.multiplier || 0).toFixed(2)}` : ''}
                                        </p>
                                    )}
                                </section>
                            )}
                            {activeCase && <CaseDropOdds caseName={activeCase.name} rows={dropOdds} />}
                            <CaseCategorySummary category={activeCategoryMeta} stats={activeCategoryStats} />
                            <div className="cases-opening-timeline" aria-hidden={!running && results.length === 0}>
                                {CASE_VISIBLE_PHASES.map(phase => (
                                    <span
                                        key={phase}
                                        className={(hasReachedCasePhase(casePhase, phase) || results.length > 0) ? 'active' : ''}
                                    >
                                        <i />
                                        {phase === 'arming' ? 'Unlock' : phase === 'lid' ? 'Lid' : phase === 'spin' ? 'Reel' : phase === 'slowdown' ? 'Slow' : phase === 'land' ? 'Pointer' : 'Reveal'}
                                    </span>
                                ))}
                            </div>
                            <CaseCatalogBrowser
                                activeCase={activeCase}
                                casePrice={casePrice}
                                casePhase={casePhase}
                                running={running}
                                category={category}
                                categoryLabel={activeCategoryMeta.label}
                                categoryCases={categoryCases}
                                categoryStats={categoryStats}
                                collapsed={browserCollapsed}
                                loading={stageLoading || !allCases}
                                search={caseGridSearch}
                                previewRows={tracks.length === 0 ? reelPreviewRows : null}
                                onToggle={() => setBrowserCollapsed(v => !v)}
                                onSearch={setCaseGridSearch}
                                onCategory={selectCategory}
                                onCase={selectCase}
                            />
                            <div className="cases-reel-area" ref={reelAreaRef}>
                            {tracks.length === 0 && reelPreviewRows.length > 0 && (
                                <div className="cases-idle-reel" aria-label="Case item preview reel">
                                    <div className="cases-idle-reel-head">
                                        <span>Live drop reel</span>
                                        <small>Ready to roll</small>
                                    </div>
                                    <div className="cases-carousel-frame cases-idle-reel-frame">
                                        <div className="cases-carousel-track cases-idle-reel-track">
                                            {reelPreviewRows[0].map((item, idx) => (
                                                <CaseReelTile
                                                    key={`idle-${idx}-${item.id}-${item.variantKey || 'base'}`}
                                                    item={item}
                                                    rowIndex={0}
                                                    tileIndex={idx}
                                                />
                                            ))}
                                        </div>
                                        <span className="cases-carousel-pointer" />
                                        <CasePrecisionPointer />
                                    </div>
                                </div>
                            )}
                            {tracks.length > 0 && rows === 10 && (
                                <CaseMultiOpenGrid
                                    activeCase={activeCase}
                                    casePhase={casePhase}
                                    results={results}
                                    trackOffsets={trackOffsets}
                                    tracks={tracks}
                                    settledRows={settledRows}
                                    finaleRow={finaleRow}
                                    tickFlash={tickFlash}
                                />
                            )}
                            {tracks.length > 0 && rows !== 10 && (
                                <div className="cases-rows" data-case-layout="stacked-rows">
                                    {tracks.map((track, ti) => (
                                        <div key={ti} className={`cases-carousel-frame${tickFlash ? ' is-ticking' : ''}`} data-case-row-index={ti}>
                                            <div
                                                className={`cases-carousel-track${settling ? ' is-settling' : ''}`}
                                                style={{
                                                    transform: `translate(${trackOffsets[ti] || 0}px, -50%)`,
                                                    transition: results.length || running ? 'none' : undefined,
                                                }}
                                            >
                                                {track.map((item, idx) => {
                                                    const isTarget = idx === CASE_PRIZE_INDEX
                                                    const targetReady = isTarget && (hasReachedCasePhase(casePhase, 'reveal') || results.length > 0)
                                                    return (
                                                        <CaseReelTile
                                                            key={`${ti}-${idx}-${item.id}-${item.variantKey || 'base'}`}
                                                            item={item}
                                                            rowIndex={ti}
                                                            tileIndex={idx}
                                                            targetReady={targetReady}
                                                            isPrize={isTarget && results.length > 0}
                                                        />
                                                    )
                                                })}
                                            </div>
                                            <span className="cases-carousel-pointer" />
                                            <CasePrecisionPointer />
                                        </div>
                                    ))}
                                </div>
                            )}
                            {results.length > 0 && (
                                <div className="cases-results-panel" aria-live="polite" ref={resultsPanelRef}>
                                    {settlementSummary && (
                                        <div className="cases-round-summary">
                                            <span>
                                                <small>Rows</small>
                                                <strong>{settlementSummary.resultCount}/{settlementSummary.rows}</strong>
                                            </span>
                                            <span>
                                                <small>Total stake</small>
                                                <strong>{formatCredits(settlementSummary.stake)}</strong>
                                            </span>
                                            <span>
                                                <small>Total return</small>
                                                <strong>{formatCredits(settlementSummary.totalReturn)}</strong>
                                            </span>
                                            <span className={settlementSummary.profit >= 0 ? 'pos' : 'neg'}>
                                                <small>P/L</small>
                                                <strong>{settlementSummary.profit >= 0 ? '+' : ''}{formatCredits(settlementSummary.profit)}</strong>
                                            </span>
                                        </div>
                                    )}
                                    <div className="cases-result-row">
                                        {results.map((r, i) => (
                                            <div
                                                key={i}
                                                className={`cases-result-card ${results.length === 1 ? 'single' : ''} ${RARE_TIERS.has(r.rarity) ? 'rare' : ''} ${r.rarity === 'Contraband' || r.rarity === '★' ? 'tier-contraband' : ''} ${i === finaleRow && finaleRow >= 0 ? 'is-finale' : ''} ${r.statTrak ? 'stattrak' : ''} ${r.souvenir ? 'souvenir' : ''}`}
                                                style={{ '--rarity': r.color }}
                                                data-case-row-index={i}
                                                data-case-outcome-id={r.skinId || r.id}
                                                data-case-outcome-variant={r.variantKey || ''}
                                            >
                                                <span className="cases-holo-foil" aria-hidden="true" />
                                                <CaseArt src={r.image} alt={r.name} kind={r.name} rarity={r.rarity} loading="eager" />
                                                <div className="cases-result-badges">
                                                    {r.statTrak && <b className="stattrak">StatTrak™</b>}
                                                    {r.souvenir && <b className="souvenir">Souvenir</b>}
                                                    {r.rarity && <b>{r.rarity}</b>}
                                                </div>
                                                <small>{r.name}</small>
                                                <span className="cases-result-meta">
                                                    <WearSpectrum float={r.float} wearShort={r.wearShort} />
                                                    <strong>{formatCredits(r.valueGc || 0)}</strong>
                                                </span>
                                                <span className={`cases-result-profit ${(r.profitGc || 0) >= 0 ? 'pos' : 'neg'}`}>
                                                    {(r.profitGc || 0) >= 0 ? '+' : ''}{formatCredits(r.profitGc || 0)}
                                                </span>
                                                {Number.isFinite(r.nonce) && (
                                                    <span className="cases-result-nonce" title={`Deterministic seed+nonce for this drop · nonce ${r.nonce}`}>
                                                        nonce #{r.nonce}
                                                    </span>
                                                )}
                                                {RARE_TIERS.has(r.rarity) && (
                                                    <span className="cases-particles" aria-hidden>
                                                        {Array.from({ length: 14 }).map((_, p) => (
                                                            <i key={p} style={{ '--dx': `${(Math.cos(p * 0.448) * 80).toFixed(0)}px`, '--dy': `${(Math.sin(p * 0.448) * 80).toFixed(0)}px`, '--delay': `${p * 22}ms` }} />
                                                        ))}
                                                    </span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            </div>
                            <div className="cases-stack-row">
                                <MultiplierBadge label="Rows" value={rows} suffix="" size="sm" state={running ? 'active' : 'idle'} />
                                {activeCase && (
                                    <>
                                        <span className="cases-stack-pill">Case {formatCredits(casePrice)}</span>
                                        <span className="cases-stack-pill">Total {formatCredits(totalStake)}</span>
                                        <span className="cases-stack-pill">{quickOpen ? 'Quick open' : 'Full spin'}</span>
                                        <span className="cases-stack-pill">{autoOpen ? 'Auto armed' : 'Manual'}</span>
                                        <span style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
                                            {activeCase.items.length} skins · {activeCase.type || 'Case'}
                                        </span>
                                    </>
                                )}
                            </div>
                            <CaseFairnessPanel refreshKey={fairnessKey} />
                            {celebrationDrop && (
                                <div
                                    className={`cases-prize-popover${(celebrationDrop.rarity === 'Contraband' || celebrationDrop.rarity === '★') ? ' case-tier-contraband-reveal' : ''}`}
                                    key={shakeKey || undefined}
                                    style={{ '--rarity': celebrationDrop.color }}
                                    role="status"
                                    aria-label="Rare drop"
                                >
                                    <div className="cases-prize-card">
                                        <span className="cases-holo-foil" aria-hidden="true" />
                                        <CaseArt src={celebrationDrop.image} alt={celebrationDrop.name} kind={celebrationDrop.name} rarity={celebrationDrop.rarity} loading="eager" />
                                        <span>
                                            {celebrationDrop.statTrak && <em>StatTrak™ </em>}
                                            {celebrationDrop.souvenir && <em>Souvenir </em>}
                                            {celebrationDrop.name}
                                        </span>
                                        <strong>{formatCredits(celebrationDrop.valueGc || 0)}</strong>
                                        <div className="cases-wear-float" aria-label={`Wear float ${celebrationDrop.float?.toFixed?.(3) ?? '—'}`}>
                                            <span className="cases-wear-float-track"><i style={{ width: `${getWearFloatPercent(celebrationDrop.float)}%` }} /></span>
                                            <small>{celebrationDrop.wearShort || 'Wear unknown'} · float {celebrationDrop.float?.toFixed?.(3) ?? '—'}</small>
                                        </div>
                                        <small>{(celebrationDrop.profitGc || 0) >= 0 ? '+' : ''}{formatCredits(celebrationDrop.profitGc || 0)} vs open</small>
                                        <span className="cases-particles" aria-hidden>
                                            {Array.from({ length: 18 }).map((_, p) => (
                                                <i key={p} style={{ '--dx': `${(Math.cos(p * 0.349) * 92).toFixed(0)}px`, '--dy': `${(Math.sin(p * 0.349) * 92).toFixed(0)}px`, '--delay': `${p * 18}ms` }} />
                                            ))}
                                        </span>
                                    </div>
                                </div>
                            )}
                        </>
                    )}

                    {view === 'history' && (
                        <div className="cases-history">
                            <header className="cases-history-head">
                                <strong>Drop history</strong>
                                <small>last {Math.min(collection.drops.length, 400)} drops</small>
                                {collection.drops.length > 0 && (
                                    <button className="cases-reset-btn" onClick={() => collection.reset()}>Reset</button>
                                )}
                            </header>
                            <div className="cases-filters">
                                <input
                                    type="search"
                                    className="cases-search"
                                    value={historyFilter}
                                    onChange={e => setHistoryFilter(e.target.value)}
                                    placeholder="Filter by skin name..."
                                />
                                {renderRarityFilter(historyRarityFilter, setHistoryRarityFilter)}
                            </div>
                            {filteredDrops.length === 0 ? (
                                <p className="cases-empty">{collection.drops.length === 0 ? 'No drops yet. Open a case to start filling the collection.' : 'No drops match those filters.'}</p>
                            ) : (
                                <ul className="cases-history-list">
                                    {filteredDrops.map((d, i) => (
                                        <li key={`${d.key}-${d.ts}-${i}`} className={RARE_TIERS.has(d.rarity) ? 'rare' : ''} style={{ '--rarity': d.color }}>
                                            <CaseArt src={d.image} alt={d.name} kind={d.name} rarity={d.rarity} />
                                            <span className="cases-history-name">
                                                {d.statTrak && <em className="cases-tag-st">ST™</em>}
                                                {d.souvenir && <em className="cases-tag-sv">SV</em>}
                                                {d.name}
                                            </span>
                                            <span className="cases-history-rarity">{d.rarity || ''}</span>
                                            <span className="cases-history-wear">{d.wearShort} · {d.float?.toFixed(3) ?? '—'}</span>
                                            <span className="cases-history-case">{d.caseName || ''}</span>
                                            <strong>{d.valueGc ? formatCredits(d.valueGc) : `×${(d.multiplier || 0).toFixed(2)}`}</strong>
                                            <em>{formatRelative(d.ts)}</em>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}

                    {view === 'pokedex' && (
                        <CaseInventoryView
                            collection={collection}
                            filters={inventoryFilters}
                            filterRows={inventoryFilterRows}
                            page={inventoryPageData}
                            lockedSkins={lockedSkins}
                            lockedCount={collectionLockedCount}
                            onSearch={setInventoryFilter}
                            onSort={setInventorySort}
                            onRarity={setInventoryRarity}
                            onWear={setInventoryWear}
                            onToggleFavorites={() => setInventoryFavoritesOnly(v => !v)}
                            onToggleArchive={() => setInventoryShowArchived(v => !v)}
                            onPage={setInventoryPage}
                            onExport={exportCaseInventory}
                            onImport={importCaseInventory}
                            onOpenTradeUp={() => setTradeUpOpen(true)}
                        />
                    )}

                    <ActionLockOverlay active={running} label={casePhaseLabel(casePhase, rows)} />
                    {toast && <ResultToast result={toast} onDismiss={() => setToast(null)} />}
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('cases')} />
            <EducationPanel definition={casesDefinition} betAmount={totalStake} winProbability={educationMetrics?.winChance} expectedGrossMultiplier={educationMetrics?.rtp} effectiveRtp={educationMetrics?.rtp} rtpLabel="Final payout RTP" rtpNote={educationMetrics ? `Base item EV ${formatCredits(educationMetrics.baseEv)} per drop, before modifiers. Final gross EV ${formatCredits(educationMetrics.grossEv)} and net EV ${formatCredits(educationMetrics.netEv)} for ${rows} row(s) at ${formatCredits(totalStake)}. Includes weighted wear, 10% StatTrak and 6% souvenir conditional on no StatTrak, with each payout rounded to 0.01 GC. Float does not change value; simulator modifiers apply to every item. Win means strictly above price (single drop only). ${activeCase.priceSource === 'fallback-ev' ? 'Fallback/manifest EV-based price, floored at 1 GC; not a target 92% RTP or live market quote.' : 'Uses the displayed opening price and normalized item values.'}` : 'Final payout expectation unavailable until a case loads.'} balance={balance} recentProfit={recentProfit} />
            {tradeUpOpen && (
                <CaseTradeUpPanel
                    drops={collection.drops}
                    catalogItems={tradeUpCatalogItems}
                    collection={collection}
                    onClose={() => setTradeUpOpen(false)}
                    onComplete={completeTradeUp}
                />
            )}
            {dockPortal && view === 'open' && createPortal(
                <div className="cases-mobile-dock" data-cases-mobile-dock data-ux-surface="dock">
                    <button
                        type="button"
                        className={`cases-mobile-quick ${quickOpen ? 'active' : ''}`}
                        aria-pressed={quickOpen}
                        disabled={running}
                        onClick={() => setQuickOpen(v => !v)}
                    >
                        <span>Quick</span>
                        <strong>{quickOpen ? 'On' : 'Off'}</strong>
                    </button>
                    <div className="cases-mobile-summary">
                        <span>{activeCase?.name || 'Loading case'}</span>
                        <strong>×{rows} · {formatCredits(totalStake)}</strong>
                    </div>
                    {running ? (
                        <button
                            type="button"
                            className="cases-mobile-open cases-mobile-skip"
                            data-cases-mobile-action="case-skip"
                            data-mobile-hit-target="primary"
                            onClick={skipCaseAnimation}
                        >
                            Skip
                        </button>
                    ) : (
                        <button
                            ref={mobileOpenButtonRef}
                            type="button"
                            className={`cases-mobile-open ${isHolding ? 'is-auto-arming' : ''}`}
                            data-cases-mobile-open
                            data-cases-mobile-action={results.length > 0 ? 'case-open-again' : 'case-open'}
                            data-mobile-hit-target="primary"
                            aria-label={`${results.length > 0 ? 'OPEN AGAIN' : 'OPEN CASE'} for ${formatCredits(totalStake)}`}
                            onClick={() => performPlay({ betAmount: casePrice })}
                            onMouseDown={handleOpenMouseDown}
                            onMouseUp={handleOpenMouseUp}
                            onMouseLeave={handleOpenMouseUp}
                            onTouchStart={handleOpenMouseDown}
                            onTouchEnd={handleOpenMouseUp}
                            disabled={!casesReady || balance < totalStake}
                        >
                            {results.length > 0 ? `OPEN AGAIN ×${rows}` : `OPEN CASE ×${rows}`}
                        </button>
                    )}
                </div>,
                dockPortal,
            )}
        </GameShell>
    )
}
