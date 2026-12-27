import { useEffect, useMemo, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronRight } from 'lucide-react'
import EventRow from './EventRow'

const DEFAULT_OPEN_LEAGUES = 2
const DEFAULT_VISIBLE_GROUPS = 6
const DEFAULT_EVENTS_PER_GROUP = 3

function groupEvents(events) {
    return events.reduce((groups, event) => {
        const day = new Date(event.startsAt)
        const dayLabel = Number.isNaN(day.getTime())
            ? 'Upcoming'
            : day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
        const key = `${event.leagueId}-${dayLabel}`
        if (!groups[key]) groups[key] = { key, leagueId: event.leagueId, dayLabel, events: [] }
        groups[key].events.push(event)
        return groups
    }, {})
}

function EventList({ title = 'Events', events, leagues, loading = false, selectedIds, onToggleSelection, onOpenEvent }) {
    const leagueMap = useMemo(() => new Map(leagues.map(league => [league.id, league])), [leagues])
    const groups = useMemo(() => Object.values(groupEvents(events)), [events])
    const [toggledGroups, setToggledGroups] = useState({})
    const [expandedCounts, setExpandedCounts] = useState({})
    const [visibleGroupCount, setVisibleGroupCount] = useState(DEFAULT_VISIBLE_GROUPS)

    useEffect(() => {
        setToggledGroups({})
        setExpandedCounts({})
        setVisibleGroupCount(DEFAULT_VISIBLE_GROUPS)
    }, [title])

    const visibleGroups = groups.slice(0, visibleGroupCount)
    const remainingGroups = Math.max(0, groups.length - visibleGroups.length)

    return (
        <section className="sb-event-list">
            <div className="sb-section-title">
                <CalendarDays size={18} />
                <h2>{title}</h2>
            </div>
            {loading && groups.length === 0 ? (
                <div className="sb-skeleton-list" role="status" aria-live="polite" aria-label="Loading live fixtures">
                    {[0, 1, 2, 3].map(idx => (
                        <div key={idx} className="sb-skeleton-row">
                            <span className="sb-skeleton-bar is-wide" />
                            <span className="sb-skeleton-bar" />
                        </div>
                    ))}
                </div>
            ) : groups.length === 0 ? (
                <div className="sb-empty-panel">No events in this view.</div>
            ) : (
                <>
                    {visibleGroups.map((group, index) => {
                        const league = leagueMap.get(group.leagueId)
                        const isOpen = Object.hasOwn(toggledGroups, group.key)
                            ? toggledGroups[group.key]
                            : index < DEFAULT_OPEN_LEAGUES
                        const maxEvents = expandedCounts[group.key] || DEFAULT_EVENTS_PER_GROUP
                        const shownEvents = isOpen ? group.events.slice(0, maxEvents) : []
                        const remainingEvents = isOpen ? Math.max(0, group.events.length - shownEvents.length) : 0

                        return (
                            <div key={group.key} className={`sb-league-group ${isOpen ? 'is-open' : 'is-collapsed'}`}>
                                <button
                                    type="button"
                                    className="sb-league-header"
                                    aria-expanded={isOpen}
                                    onClick={() => setToggledGroups(prev => ({ ...prev, [group.key]: !isOpen }))}
                                >
                                    <strong>
                                        {isOpen ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                                        {league?.label || group.leagueId}
                                    </strong>
                                    <span className="sb-league-meta">
                                        <b>{group.events.length}</b>
                                        <span>{group.dayLabel}</span>
                                    </span>
                                </button>
                                {shownEvents.map(event => (
                                    <EventRow
                                        key={event.id}
                                        event={event}
                                        league={league}
                                        selectedIds={selectedIds}
                                        onToggleSelection={onToggleSelection}
                                        onOpenEvent={onOpenEvent}
                                    />
                                ))}
                                {remainingEvents > 0 ? (
                                    <button
                                        type="button"
                                        className="sb-show-more-btn"
                                        onClick={() => setExpandedCounts(prev => ({ ...prev, [group.key]: group.events.length }))}
                                    >
                                        Show {remainingEvents} more {remainingEvents === 1 ? 'fixture' : 'fixtures'}
                                    </button>
                                ) : null}
                            </div>
                        )
                    })}
                    {remainingGroups > 0 ? (
                        <button
                            type="button"
                            className="sb-show-more-btn is-leagues"
                            onClick={() => setVisibleGroupCount(count => count + DEFAULT_VISIBLE_GROUPS)}
                        >
                            Show more leagues ({remainingGroups} remaining)
                        </button>
                    ) : null}
                </>
            )}
        </section>
    )
}

export default EventList
