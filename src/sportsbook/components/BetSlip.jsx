import { useMemo, useState } from 'react'
import { Settings, Ticket, Trash2, X } from 'lucide-react'
import { analyzeTicket } from '../sportsbookEducation'
import { BET_MODES, ODDS_POLICIES, formatOdds, quoteTicket } from '../sportsbookMath'
import { validateTicket } from '../sportsbookState'
import { formatObservedAge, presentCashout, presentTicketLifecycle } from '../sportsbookPresentation'
import OddsCoach from './OddsCoach'

const modeLabels = {
    [BET_MODES.SINGLES]: 'Singles',
    [BET_MODES.MULTI]: 'Multi',
    [BET_MODES.SYSTEM_2]: 'System 2',
}

const lifecycleTabs = [
    { value: 'slip', label: 'Slip' },
    { value: 'active', label: 'Active' },
    { value: 'settled', label: 'Settled' },
]

function isActiveTicket(ticket) {
    return ticket?.status === 'active' || ticket?.status === 'accepted'
}

function formatGc(value) {
    return `GC ${Number(value || 0).toFixed(2)}`
}

function legStatus(leg = {}) {
    if (leg.status) return leg.reason === 'push' ? 'push' : leg.status
    if (leg.won === true) return 'won'
    if (leg.won === false) return 'lost'
    return 'pending'
}

function formatEventSnapshot(event) {
    if (!event) return 'Score update pending'
    const homeScore = event.homeScore ?? event.score?.home
    const awayScore = event.awayScore ?? event.score?.away
    const status = event.status === 'settled' ? 'Final' : event.status || 'Pending'
    const score = homeScore !== undefined && awayScore !== undefined ? ` · ${homeScore}-${awayScore}` : ''
    return `${status}${score}`
}

function TicketSnapshot({ ticket, eventMap, cashoutValuation, onCashOut }) {
    const legs = ticket.legs?.length ? ticket.legs : ticket.selections || []
    const pending = legs.filter(leg => legStatus(leg) === 'pending')
    const focusLeg = pending[0] || legs[0] || {}
    const event = eventMap.get(focusLeg.eventId)
    const settled = ticket.status === 'settled' || ticket.status === 'cashed_out'
    const profit = Number(ticket.profit || 0)
    const statusClass = settled ? 'is-settled' : 'is-active'
    const lifecycle = presentTicketLifecycle(ticket)
    const cashout = presentCashout(cashoutValuation)
    const resultLabel = lifecycle.label
    const offer = isActiveTicket(ticket) && cashout.available ? cashout.amount : null
    const cashoutReasonId = `cashout-reason-${ticket.id}`

    return (
        <article className={`sb-slip-ticket ${statusClass}`}>
            <header>
                <span>{modeLabels[ticket.mode] || ticket.mode} · {legs.length} legs</span>
                <b className={`sb-life-badge ${statusClass}`}>{resultLabel}</b>
            </header>
            <p>{focusLeg.eventLabel || 'Practice ticket'}</p>
            <small>{formatEventSnapshot(event)}{focusLeg.reason && focusLeg.reason !== 'pending' ? ` · ${focusLeg.reason}` : ''}</small>
            <small>{focusLeg.bookmaker || 'Bookmaker unavailable'} · {focusLeg.provider || 'Source unavailable'} · accepted {formatOdds(focusLeg.acceptedOdds || focusLeg.odds || 0, 'decimal')} · {formatObservedAge(focusLeg.observedAt)}</small>
            <footer>
                <span>Stake {formatGc(ticket.stake)}</span>
                <span>{settled ? `Returned ${formatGc(ticket.payout)}` : `${ticket.mode === BET_MODES.SYSTEM_2 ? 'All legs win:' : 'Est.'} ${formatGc(ticket.estimatedPayout)}`}</span>
                {settled ? <strong className={profit >= 0 ? 'is-positive' : 'is-negative'}>{profit >= 0 ? '+' : ''}{formatGc(profit)}</strong> : null}
            </footer>
            {onCashOut && offer > 0 ? (
                <button type="button" className="sb-cashout-btn" onClick={() => onCashOut(ticket.id, cashout.valuationFingerprint)} data-ux-primary-action>
                    {cashout.actionLabel}
                </button>
            ) : onCashOut && isActiveTicket(ticket) ? (
                <>
                    <button type="button" className="sb-cashout-btn" disabled aria-describedby={cashoutReasonId}>Simulated cash-out unavailable</button>
                    <p className="sb-cashout-reason" id={cashoutReasonId}>{cashout.message}</p>
                </>
            ) : null}
        </article>
    )
}

function TicketList({ tickets, events, cashoutValuationsByTicketId, emptyTitle, emptyCopy, onCashOut }) {
    const eventMap = useMemo(() => new Map(events.map(event => [event.id, event])), [events])

    if (tickets.length === 0) {
        return (
            <div className="sb-slip-empty is-compact">
                <Ticket size={24} />
                <strong>{emptyTitle}</strong>
                <p>{emptyCopy}</p>
            </div>
        )
    }

    return (
        <div className="sb-slip-ticket-list">
            {tickets.map(ticket => <TicketSnapshot key={ticket.id} ticket={ticket} eventMap={eventMap} cashoutValuation={cashoutValuationsByTicketId.get(ticket.id)} onCashOut={onCashOut} />)}
        </div>
    )
}

function BetSlipSettings({ settings, onChange, onClose }) {
    return (
        <div className="sb-slip-settings">
            <div className="sb-slip-settings-head">
                <strong>Practice Slip Settings</strong>
                <button type="button" onClick={onClose} aria-label="Close settings"><X size={16} /></button>
            </div>
            <label>
                <span>Default order</span>
                <select value={settings.order} onChange={event => onChange({ ...settings, order: event.target.value })}>
                    <option value="singles-first">Singles First</option>
                    <option value="multis-first">Multis First</option>
                </select>
            </label>
            <label>
                <span>Odds changes</span>
                <select value={settings.oddsPolicy} onChange={event => onChange({ ...settings, oddsPolicy: event.target.value })}>
                    <option value={ODDS_POLICIES.ACCEPT_ANY}>Accept Any Odds</option>
                    <option value={ODDS_POLICIES.ACCEPT_HIGHER}>Accept Only Higher Odds</option>
                    <option value={ODDS_POLICIES.NO_CHANGES}>No Odds Changes Accepted</option>
                </select>
            </label>
            <label>
                <span>Odds format</span>
                <select value={settings.oddsFormat || 'decimal'} onChange={event => onChange({ ...settings, oddsFormat: event.target.value })}>
                    <option value="decimal">Decimal</option>
                    <option value="american">American</option>
                    <option value="fractional">Fractional</option>
                </select>
            </label>
        </div>
    )
}

function BetSlip({ selections = [], tickets = [], events = [], cashoutValuationsByTicketId = new Map(), stake, mode, settings, balance, placing, onStakeChange, onModeChange, onSettingsChange, onRemove, onClear, onAcceptOdds, onPlace, onCashOut, onClose, headingId }) {
    const [showSettings, setShowSettings] = useState(false)
    const [activeTab, setActiveTab] = useState('slip')
    const quote = quoteTicket({ selections, stake, mode })
    const systemPairs = mode === BET_MODES.SYSTEM_2
        ? (quote.combinations ? quote : quoteTicket({ selections, stake: 1, mode })).combinationDetails
        : []
    const analysis = analyzeTicket({ selections, stake, mode, quote })
    const validation = validateTicket({ selections, stake, balance, settings, mode })
    const status = placing ? 'placing' : selections.length === 0 ? 'empty' : validation.valid ? 'ready' : validation.needsManualAccept ? 'odds-changed' : 'selected'
    const activeTickets = tickets.filter(isActiveTicket)
    const settledTickets = tickets.filter(ticket => ticket.status === 'settled' || ticket.status === 'cashed_out')
    const tabCounts = { slip: selections.length, active: activeTickets.length, settled: settledTickets.length }

    return (
        <aside className="sb-betslip" data-ux-surface="controls">
            <header className="sb-slip-header">
                <div>
                    <Ticket size={18} />
                     <strong id={headingId}>Practice ticket</strong>
                    <span>{selections.length}</span>
                </div>
                <div>
                    <button type="button" aria-label="Bet slip settings" onClick={() => { setActiveTab('slip'); setShowSettings(value => !value) }}><Settings size={17} /></button>
                    {onClose ? <button type="button" aria-label="Close bet slip" onClick={onClose}><X size={17} /></button> : null}
                </div>
            </header>

            <nav className="sb-slip-tabs" aria-label="Practice ticket lifecycle">
                {lifecycleTabs.map(tab => (
                    <button
                        key={tab.value}
                        type="button"
                        className={activeTab === tab.value ? 'is-active' : ''}
                        aria-pressed={activeTab === tab.value}
                        onClick={() => setActiveTab(tab.value)}
                    >
                        <span>{tab.label}</span>
                        <b>{tabCounts[tab.value]}</b>
                    </button>
                ))}
            </nav>

            {activeTab === 'slip' ? (
                <>
                    {showSettings ? <BetSlipSettings settings={settings} onChange={onSettingsChange} onClose={() => setShowSettings(false)} /> : null}

                    <div className="sb-slip-mode">
                        {Object.entries(modeLabels).map(([value, label]) => (
                            <button key={value} type="button" className={mode === value ? 'is-active' : ''} aria-pressed={mode === value} onClick={() => onModeChange(value)}>
                                {label}
                            </button>
                        ))}
                    </div>

                    <div className="sb-slip-coach">
                        <OddsCoach analysis={analysis} variant="chip" label="Analyze ticket" />
                    </div>

                    {selections.length === 0 ? (
                        <div className="sb-slip-empty" id="slip-empty-reason">
                            <Ticket size={28} />
                            <strong>Your practice slip is empty</strong>
                            <p>Select a price to build a fake-credit ticket.</p>
                        </div>
                    ) : (
                        <div className="sb-slip-selections">
                            {mode !== BET_MODES.SINGLES && selections.length >= 2 ? (
                                <section className="sb-slip-section">
                                    <h3>{mode === BET_MODES.MULTI ? `${selections.length} Leg Multi` : `2-of-${selections.length} System`}</h3>
                                    {mode === BET_MODES.MULTI ? (
                                        <div className="sb-slip-total-odds">
                                            <span>Total Odds</span>
                                            <strong>{quote.totalOdds ? formatOdds(quote.totalOdds, settings.oddsFormat) : '-'}</strong>
                                        </div>
                                    ) : (
                                        <>
                                            <p>{systemPairs.length} two-leg {systemPairs.length === 1 ? 'pair' : 'pairs'} · {formatGc(quote.stakePerCombo)} per pair</p>
                                            <p>A losing pick makes its pair return zero; other pairs can still return credits. A void pick uses 1.00×; two void picks return that pair’s stake. Total return below assumes all legs win.</p>
                                            {systemPairs.map(pair => (
                                                <article className="sb-slip-leg" key={pair.id}>
                                                    <strong>{pair.selectionIds.map(id => selections.find((selection, index) => String(selection.selectionId || selection.id || index) === id)?.label).join(' + ')}</strong>
                                                    <span>Pair odds: {formatOdds(pair.oddsProduct, settings.oddsFormat)}</span>
                                                    <span>Return if both win: {formatGc(quote.combinations ? pair.estimatedReturn : 0)}</span>
                                                </article>
                                            ))}
                                        </>
                                    )}
                                </section>
                            ) : null}

                            <section className="sb-slip-section">
                                <h3>Single Picks</h3>
                                {selections.map(selection => (
                                    <article key={selection.selectionId} className={`sb-slip-leg ${selection.oddsChanged ? 'has-odds-change' : ''} ${selection.suspended ? 'is-suspended' : ''}`}>
                                        <button type="button" aria-label="Remove selection" onClick={() => onRemove(selection.selectionId)}>
                                            <X size={15} />
                                        </button>
                                        <small>{selection.eventLabel}</small>
                                        <span>{selection.marketLabel}</span>
                                        <strong>{selection.label}<b>{formatOdds(selection.acceptedOdds, settings.oddsFormat)}</b></strong>
                                        <small>{selection.bookmaker} · {selection.provider} · {formatObservedAge(selection.observedAt)}</small>
                                        {selection.oddsChanged ? (
                                            <div className="sb-odds-change">
                                                Was {formatOdds(selection.acceptedOdds, settings.oddsFormat)}
                                                <button type="button" onClick={() => onAcceptOdds(selection.selectionId)}>Accept</button>
                                            </div>
                                        ) : null}
                                        {selection.suspended ? <em>Suspended</em> : null}
                                    </article>
                                ))}
                            </section>
                        </div>
                    )}

                    <label className="sb-slip-stake">
                        <span>Total Practice Stake</span>
                        <div className="sb-stake-field">
                            <em>GC</em>
                            <input
                                type="number"
                                min="0"
                                step="1"
                                value={stake}
                                onChange={event => onStakeChange(Math.max(0, Number(event.target.value) || 0))}
                            />
                        </div>
                    </label>

                    <div className="sb-stake-chips">
                        {[5, 10, 25, 50].map(amount => (
                            <button key={amount} type="button" onClick={() => onStakeChange(Math.max(0, Number(stake) || 0) + amount)}>
                                +{amount}
                            </button>
                        ))}
                        <button type="button" onClick={() => onStakeChange(Math.max(0, Math.floor(Number(balance) || 0)))}>Max</button>
                    </div>

                    <div className="sb-slip-payout">
                        <span>{mode === BET_MODES.SYSTEM_2 ? 'Total return if all legs win' : 'Est. Return'}</span>
                        <strong>{formatGc(quote.estimatedPayout)}</strong>
                    </div>

                    <div className="sb-slip-metrics">
                        <div><span>Status</span><strong>{status}</strong></div>

                        <div><span>Balance</span><strong>{formatGc(balance)}</strong></div>
                    </div>

                    {!validation.valid && selections.length > 0 ? <p className="sb-slip-reason" id="slip-validation-reason">{validation.reason}</p> : null}

                    <div className="sb-slip-actions">
                        <button type="button" className="sb-clear-btn" onClick={onClear} disabled={selections.length === 0} aria-describedby={selections.length === 0 ? 'slip-empty-reason' : undefined}>
                            <Trash2 size={15} />
                            Clear
                        </button>
                        <button type="button" className="sb-place-btn" onClick={onPlace} disabled={!validation.valid || placing} aria-describedby={!validation.valid ? (selections.length === 0 ? 'slip-empty-reason' : 'slip-validation-reason') : undefined} data-ux-primary-action>
                            {placing ? 'Placing...' : (
                                <>
                                    <span>Place Practice Bet</span>
                                    {validation.valid && quote.estimatedPayout > 0 ? <b>{mode === BET_MODES.SYSTEM_2 ? 'All legs win: ' : ''}{formatGc(quote.estimatedPayout)}</b> : null}
                                </>
                            )}
                        </button>
                    </div>
                </>
            ) : (
                <section className="sb-slip-lifecycle-panel">
                    <header className="sb-slip-lifecycle-head">
                        <strong>{activeTab === 'active' ? 'Active practice tickets' : 'Settled practice tickets'}</strong>
                        <span>{tabCounts[activeTab]}</span>
                    </header>
                    <p>{activeTab === 'active' ? 'Pending legs update from event score/status in the fake-credit simulator.' : 'Finished practice tickets show returned GC and decision-review context.'}</p>
                    <TicketList
                        tickets={activeTab === 'active' ? activeTickets : settledTickets}
                        events={events}
                        cashoutValuationsByTicketId={cashoutValuationsByTicketId}
                        emptyTitle={activeTab === 'active' ? 'No active tickets' : 'No settled tickets'}
                        emptyCopy={activeTab === 'active' ? 'Place a practice ticket to track pending legs here.' : 'Completed local practice results will appear here.'}
                        onCashOut={activeTab === 'active' ? onCashOut : undefined}
                    />
                </section>
            )}
        </aside>
    )
}

export default BetSlip
