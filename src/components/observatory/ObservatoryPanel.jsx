import { memo, useContext, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck, Layers, AlertTriangle, Activity } from 'lucide-react'
import { useGlobalPnl } from '../../hooks/useGlobalPnl'
import CreditContext from '../../context/CreditContext'
import { readAuthoritySnapshot } from '../../authority/gameLedger'
import {
    adaptAuthoritySnapshotToObservatory,
    adaptLegacyHistoryToObservatory,
    buildBlackjackReferenceSample,
} from '../../observatory'

function fmtCents(cents) {
    if (cents == null || !Number.isFinite(cents)) return 'Unknown'
    const prefix = cents < 0 ? '-' : ''
    const abs = Math.abs(cents) / 100
    return `${prefix}GC ${abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function fmtSignedCents(cents) {
    if (cents == null || !Number.isFinite(cents)) return 'Unknown'
    const sign = cents > 0 ? '+' : cents < 0 ? '-' : ''
    const abs = Math.abs(cents) / 100
    return `${sign}GC ${abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function fmtRtp(ratio) {
    if (ratio == null || !Number.isFinite(ratio)) return 'Unknown'
    return `${(ratio * 100).toFixed(1)}%`
}

function fmtCardValue(card) {
    if (card.value == null) return 'Unknown'
    return String(card.value)
}

function normalizeInitialMode(initialMode) {
    if (initialMode === 'reference' || initialMode === 'authority') return initialMode
    return 'local'
}

function ObservatoryPanel({ initialMode = 'local', authoritySnapshot } = {}) {
    const { history } = useGlobalPnl()
    const creditCtx = useContext(CreditContext)
    const balance = creditCtx?.balance ?? null

    const [viewMode, setViewMode] = useState(() => normalizeInitialMode(initialMode))
    const [liveAuthorityRaw, setLiveAuthorityRaw] = useState(
        authoritySnapshot === undefined ? null : authoritySnapshot
    )

    const alltimeCount = Array.isArray(history?.alltime) ? history.alltime.length : 0

    useEffect(() => {
        if (authoritySnapshot !== undefined) {
            setLiveAuthorityRaw(authoritySnapshot)
            return undefined
        }
        let cancelled = false
        void readAuthoritySnapshot().then((snapshot) => {
            if (!cancelled) setLiveAuthorityRaw(snapshot)
        })
        return () => {
            cancelled = true
        }
    }, [authoritySnapshot, alltimeCount, balance])

    const localSnapshot = useMemo(
        () =>
            adaptLegacyHistoryToObservatory({
                alltimeHistory: history.alltime,
                sessionHistory: history.session,
                balanceCredits: balance,
            }),
        [history.alltime, history.session, balance]
    )

    const authorityView = useMemo(
        () =>
            adaptAuthoritySnapshotToObservatory(liveAuthorityRaw, {
                balanceCredits: balance,
            }),
        [liveAuthorityRaw, balance]
    )

    const referenceSnapshot = useMemo(() => buildBlackjackReferenceSample(), [])

    const active = viewMode === 'reference'
        ? referenceSnapshot
        : viewMode === 'authority'
            ? authorityView
            : localSnapshot
    const cards = active.dashboard.overview.cards
    const reconciliation = active.reconciliation

    return (
        <section
            className="insights-panel observatory-panel"
            data-ux-surface="stage"
            data-observatory-mounted="readonly"
            aria-label="Observatory Read-Only Beta"
        >
            <div className="observatory-head">
                <div>
                    <span className="observatory-badge">
                        <ShieldCheck size={14} /> Observatory Beta · Read-Only
                    </span>
                    <h2>Game Telemetry &amp; Blackjack Reconciliation</h2>
                    <p className="insights-help">{active.coverageNotice}</p>
                </div>
                <div className="observatory-toggle" role="tablist" aria-label="Observatory data source">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === 'local'}
                        className={viewMode === 'local' ? 'active' : ''}
                        onClick={() => setViewMode('local')}
                    >
                        Local Session ({localSnapshot.legacyRoundCount})
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === 'authority'}
                        className={viewMode === 'authority' ? 'active' : ''}
                        onClick={() => setViewMode('authority')}
                    >
                        Live Authority ({authorityView.authorityRoundCount})
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === 'reference'}
                        className={viewMode === 'reference' ? 'active' : ''}
                        onClick={() => setViewMode('reference')}
                    >
                        Blackjack Reference Slice (Synthetic)
                    </button>
                </div>
            </div>

            <div className="observatory-grid">
                <div className="observatory-card">
                    <span>Accepted / Settled / Open</span>
                    <strong>
                        {fmtCardValue(cards.accepted)} / {fmtCardValue(cards.settled)} / {fmtCardValue(cards.open)}
                    </strong>
                    <em>
                        {viewMode === 'local'
                            ? `${localSnapshot.legacyRoundCount} local browser history entries`
                            : viewMode === 'authority'
                                ? `${authorityView.authorityRoundCount} live authority settled rounds`
                                : 'Sample reference walkthrough'}
                    </em>
                </div>
                <div className="observatory-card">
                    <span>Authority Settled Net</span>
                    <strong>{fmtSignedCents(cards.net.value)}</strong>
                    <em>Gross returned: {fmtCents(cards.gross.value)}</em>
                </div>
                <div className="observatory-card">
                    <span>Authority Observed RTP</span>
                    <strong>{fmtRtp(cards.rtp.value)}</strong>
                    <em>Coverage: {cards.rtp.basis?.coverage ?? 'unknown'}</em>
                </div>
                <div className="observatory-card">
                    <span>Reconciliation Status</span>
                    <strong>{reconciliation?.status ?? 'partial'}</strong>
                    <em>
                        {reconciliation?.residualCents != null
                            ? `Residual: ${fmtSignedCents(reconciliation.residualCents)}`
                            : 'Durable ledger required for exact reconciliation'}
                    </em>
                </div>
            </div>

            {viewMode === 'reference' ? (
                <div className="observatory-subgrid">
                    <div className="observatory-box">
                        <h3>
                            <Layers size={15} /> Blackjack Round Explorer ({referenceSnapshot.explorer.rounds.length} synthetic rounds)
                        </h3>
                        <div className="insights-table" role="table" aria-label="Blackjack Explorer rounds">
                            <div className="insights-tr insights-th" role="row">
                                <span role="columnheader">Round</span>
                                <span role="columnheader">Disposition</span>
                                <span role="columnheader">Stake</span>
                                <span role="columnheader">Gross</span>
                            </div>
                            {referenceSnapshot.explorer.rounds.map(round => (
                                <div className="insights-tr" role="row" key={round.roundId}>
                                    <span role="cell">{round.roundId}</span>
                                    <span role="cell">{round.disposition}</span>
                                    <span role="cell">{fmtCents(round.acceptedStakeCents)}</span>
                                    <span role="cell">{fmtCents(round.committedGrossCents)}</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="observatory-box">
                        <h3>
                            <AlertTriangle size={15} /> Integrity Incidents ({referenceSnapshot.incidents.length})
                        </h3>
                        {referenceSnapshot.incidents.length === 0 ? (
                            <p className="insights-help">No unresolved obligations detected.</p>
                        ) : (
                            <ul className="observatory-list">
                                {referenceSnapshot.incidents.map(inc => (
                                    <li key={inc.incidentId}>
                                        <strong>{inc.code}</strong> ({inc.severity}) · {inc.roundId ?? 'cut'} — {inc.state}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>
            ) : viewMode === 'authority' ? (
                <div className="observatory-subgrid">
                    <div className="observatory-box">
                        <h3>
                            <Layers size={15} />{' '}
                            {(authorityView.distinctGames || []).some(g => g !== 'blackjack')
                                ? `Live Authority Round Explorer (${authorityView.authorityRounds.length} live rounds · ${authorityView.distinctGames.length} games)`
                                : `Blackjack Round Explorer (${authorityView.explorer.rounds.length} live rounds)`}
                        </h3>
                        <p className="insights-help">
                            Live authority coverage: {authorityView.migratedRoutes?.length ?? 56}/{authorityView.totalPlayableRoutes ?? 57} playable routes (Originals, Table &amp; Card Games, Poker sessions, Cases, Packs, and 21 Slots URLs; Sportsbook remains on V2 atomic localStorage).
                        </p>
                        {authorityView.explorer.rounds.length === 0 ? (
                            <p className="insights-help">
                                No durable Blackjack rounds recorded in this browser yet.{' '}
                                <Link to="/blackjack">Open Blackjack practice table →</Link> to settle a round into the read-only authority ledger.
                            </p>
                        ) : (
                            <div className="insights-table observatory-table-5col" role="table" aria-label="Live Authority Blackjack rounds">
                                <div className="insights-tr insights-th" role="row">
                                    <span role="columnheader">Round</span>
                                    <span role="columnheader">Game</span>
                                    <span role="columnheader">Disposition</span>
                                    <span role="columnheader">Stake</span>
                                    <span role="columnheader">Gross</span>
                                </div>
                                {(authorityView.authorityRounds?.length ? authorityView.authorityRounds : authorityView.explorer.rounds).map(round => (
                                    <div className="insights-tr" role="row" key={round.roundId}>
                                        <span role="cell">{round.roundId}</span>
                                        <span role="cell">{round.gameId || 'blackjack'}</span>
                                        <span role="cell">{round.disposition}</span>
                                        <span role="cell">{fmtCents(round.acceptedStakeCents)}</span>
                                        <span role="cell">{fmtCents(round.committedGrossCents)}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="observatory-box">
                        <h3>
                            <AlertTriangle size={15} /> Integrity Incidents ({authorityView.incidents.length})
                        </h3>
                        {authorityView.incidents.length === 0 ? (
                            <p className="insights-help">No unresolved obligations detected.</p>
                        ) : (
                            <ul className="observatory-list">
                                {authorityView.incidents.map(inc => (
                                    <li key={inc.incidentId}>
                                        <strong>{inc.code}</strong> ({inc.severity}) · {inc.roundId ?? 'cut'} — {inc.state}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>
            ) : (
                <div className="observatory-subgrid">
                    <div className="observatory-box">
                        <h3>
                            <Activity size={15} /> Local Blackjack Observations ({localSnapshot.blackjackRounds.length})
                        </h3>
                        {localSnapshot.blackjackRounds.length === 0 ? (
                            <p className="insights-help">
                                No local Blackjack rounds logged in this browser yet.{' '}
                                <Link to="/blackjack">Open Blackjack practice table →</Link> or switch to{' '}
                                <strong>Blackjack Reference Slice</strong> above to inspect the full authority lifecycle explorer.
                            </p>
                        ) : (
                            <div className="insights-table" role="table" aria-label="Local Blackjack rounds">
                                <div className="insights-tr insights-th" role="row">
                                    <span role="columnheader">Row</span>
                                    <span role="columnheader">Game</span>
                                    <span role="columnheader">Stake</span>
                                    <span role="columnheader">Net</span>
                                </div>
                                {localSnapshot.blackjackRounds.map(row => (
                                    <div className="insights-tr" role="row" key={row.rowId}>
                                        <span role="cell">{row.rowId}</span>
                                        <span role="cell">{row.gameId}</span>
                                        <span role="cell">{fmtCents(row.stakeCents)}</span>
                                        <span role="cell" className={row.netCents >= 0 ? 'pos' : 'neg'}>
                                            {fmtSignedCents(row.netCents)}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="observatory-box">
                        <h3>Cross-Game Authority Capabilities ({localSnapshot.capabilities.length} families)</h3>
                        <ul className="observatory-list">
                            {localSnapshot.capabilities.map(cap => (
                                <li key={cap.family}>
                                    <strong>{cap.family}</strong> ({cap.modes.join(', ')}): {cap.authoritySupport}
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>
            )}
        </section>
    )
}

export default memo(ObservatoryPanel)
