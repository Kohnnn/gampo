import { curateTopSportsbookItems, mergeMarqueeMetrics } from '../src/sportsbook/sportsbookMarquee.js'

const CACHE_TTL_MS = 5 * 60 * 1000
const PROVIDER_TIMEOUT_MS = 7000
const FEED_TIMEOUT_MS = 20_000
const MIN_EVENTS_PER_SPORT = 5
const MAX_EVENTS_PER_SPORT = 12
const MAX_VISIBLE_EVENTS = 120

const SPORTSGAMEODDS_FREE_TIER_LEAGUES = [
    'NBA',
    'NFL',
    'MLB',
    'NHL',
    'NCAAB',
    'NCAAF',
].join(',')
const SPORTSGAMEODDS_MAIN_MARKETS = [
    'points-home-game-ml-home',
    'points-away-game-ml-away',
    'points-home-game-sp-home',
    'points-away-game-sp-away',
    'points-all-game-ou-over',
    'points-all-game-ou-under',
].join(',')
const ODDS_API_IO_SPORTS = ['football', 'basketball', 'tennis', 'esports']
const ODDS_API_IO_BOOKMAKERS = ['Bet365', 'Unibet'].join(',')
const API_SPORTS_MULTI_SPORTS = [
    { key: 'baseball', host: 'v1.baseball.api-sports.io', path: '/games' },
    { key: 'basketball', host: 'v1.basketball.api-sports.io', path: '/games' },
    { key: 'handball', host: 'v1.handball.api-sports.io', path: '/games' },
    { key: 'hockey', host: 'v1.hockey.api-sports.io', path: '/games' },
    { key: 'nfl', host: 'v1.american-football.api-sports.io', path: '/games' },
    { key: 'rugby', host: 'v1.rugby.api-sports.io', path: '/games' },
    { key: 'volleyball', host: 'v1.volleyball.api-sports.io', path: '/games' },
    { key: 'formula-1', host: 'v1.formula-1.api-sports.io', path: '/races' },
    { key: 'mma', host: 'v1.mma.api-sports.io', path: '/fights' },
]

let cachedFeed = null
// Like the cache, this slot belongs to one runtime with stable provider configuration.
let pendingFeed = null
const PROVIDER_KEY_COOLDOWN = new Map()

function envValue(env, names) {
    for (const name of names) {
        const value = env?.[name]
        if (value) return value
    }
    return ''
}

function envValues(env, names) {
    const raw = envValue(env, names)
    return String(raw || '').split(',').map(part => part.trim()).filter(Boolean)
}

function quotaFromHeaders(headers, prefix) {
    const quota = {}
    const limit = headers.get('x-ratelimit-limit') || headers.get('x-rate-limit-limit')
    const remaining = headers.get('x-ratelimit-remaining') || headers.get('x-rate-limit-remaining') || headers.get('x-ratelimit-requests-remaining')
    const reset = headers.get('x-ratelimit-reset') || headers.get('x-rate-limit-reset')
    if (limit) quota.limit = Number(limit) || limit
    if (remaining) quota.remaining = Number(remaining) || remaining
    if (reset) quota.reset = reset
    return Object.keys(quota).length ? { [prefix]: quota } : {}
}

async function fetchJson(url, { headers = {}, label, deadline }) {
    const remaining = deadline - performance.now()
    if (remaining <= 0) return { ok: false, error: `${label} timed out`, quotas: {} }
    const controller = new AbortController()
    const { signal } = controller
    const timeout = setTimeout(() => controller.abort(), Math.min(PROVIDER_TIMEOUT_MS, remaining))
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                ...headers,
            },
            signal,
        })

        if (!response.ok) {
            // Upstream error bodies can contain request URLs or credentials.
            void response.body?.cancel().catch(() => {})
            const { status } = response
            const error = status === 401 || status === 403
                ? `${label} auth rejected (${status})`
                : status === 429 ? `${label} rate limited` : `${label} returned ${status}`
            return { ok: false, error, quotas: quotaFromHeaders(response.headers, label) }
        }

        return {
            ok: true,
            data: await response.json(),
            quotas: quotaFromHeaders(response.headers, label),
        }
    } catch {
        const message = signal.aborted ? `${label} timed out` : `${label} fetch failed`
        return { ok: false, error: message, quotas: {} }
    } finally {
        clearTimeout(timeout)
    }
}

async function fetchJsonWithRotatingKeys(keys, { label, makeUrl, makeHeaders, deadline }) {
    if (!keys.length) return { ok: false, error: `${label} not configured`, data: null, quotas: {} }
    const now = Date.now()
    let lastError = `${label} unavailable`
    for (const key of keys) {
        if (performance.now() >= deadline) return { ok: false, error: `${label} timed out`, data: null, quotas: {} }
        const cooldownKey = `${label}:${key}`
        if ((PROVIDER_KEY_COOLDOWN.get(cooldownKey) || 0) > now) continue
        const result = await fetchJson(makeUrl(key), { label, headers: makeHeaders(key), deadline })
        if (result.ok) return result
        lastError = result.error || lastError
        if (/auth rejected|rate limited|401|403|429/i.test(result.error || '')) {
            PROVIDER_KEY_COOLDOWN.set(cooldownKey, now + 30 * 60 * 1000)
        }
    }
    return { ok: false, error: lastError, data: null, quotas: {} }
}

const MAX_BOOKMAKERS_PER_MARKET = 4

function omitUndefined(record) {
    const out = {}
    for (const [key, value] of Object.entries(record)) {
        if (value !== undefined) out[key] = value
    }
    return out
}

function slimTeam(team) {
    if (!team || typeof team !== 'object') return team
    return omitUndefined({
        names: team.names ? omitUndefined({ long: team.names.long, medium: team.names.medium }) : undefined,
        displayName: team.displayName,
        name: team.name,
        teamName: team.teamName,
        teamID: team.teamID,
        logo: team.logo,
        image: team.image,
    })
}

function slimSportsGameOddsEvent(event) {
    if (!event || typeof event !== 'object') return event
    let slimOdds
    if (event.odds && typeof event.odds === 'object') {
        slimOdds = {}
        for (const [oddId, odd] of Object.entries(event.odds)) {
            const parts = String(oddId || '').split('-')
            if (parts.length < 5) continue
            const betTypeID = parts.at(-2)
            const periodID = parts.at(-3)
            if (periodID !== 'game' || !['ml', 'ml3way', 'sp', 'ou'].includes(betTypeID)) continue
            const byBookmaker = {}
            let count = 0
            for (const [bmId, entry] of Object.entries(odd?.byBookmaker || {})) {
                if (entry?.available === false) continue
                if (entry?.odds == null) continue
                byBookmaker[bmId] = omitUndefined({
                    odds: entry.odds,
                    spread: entry.spread,
                    overUnder: entry.overUnder,
                    lastUpdated: entry.lastUpdated || entry.updatedAt || entry.timestamp,
                })
                if (++count >= MAX_BOOKMAKERS_PER_MARKET) break
            }
            if (count > 0) slimOdds[oddId] = { byBookmaker }
        }
        if (Object.keys(slimOdds).length === 0) slimOdds = undefined
    }
    return omitUndefined({
        eventID: event.eventID,
        id: event.id,
        sportID: event.sportID,
        leagueID: event.leagueID,
        status: event.status ? omitUndefined({
            startsAt: event.status.startsAt,
            started: event.status.started,
            ended: event.status.ended,
            finalized: event.status.finalized,
        }) : undefined,
        startsAt: event.startsAt,
        startTime: event.startTime,
        teams: event.teams ? omitUndefined({
            home: slimTeam(event.teams.home),
            away: slimTeam(event.teams.away),
        }) : undefined,
        homeTeam: slimTeam(event.homeTeam),
        awayTeam: slimTeam(event.awayTeam),
        score: event.score,
        lastUpdated: event.lastUpdated || event.updatedAt,
        odds: slimOdds,
        marquee: event.marquee,
    })
}

function slimPandaScoreMatch(match) {
    if (!match || typeof match !== 'object') return match
    const opponents = Array.isArray(match.opponents)
        ? match.opponents.slice(0, 2).map(entry => omitUndefined({
            name: entry?.name,
            image_url: entry?.image_url,
            opponent: entry?.opponent ? omitUndefined({
                name: entry.opponent.name,
                image_url: entry.opponent.image_url,
                logo: entry.opponent.logo,
            }) : undefined,
        }))
        : undefined
    return omitUndefined({
        id: match.id,
        name: match.name,
        status: match.status,
        begin_at: match.begin_at,
        scheduled_at: match.scheduled_at,
        videogame: match.videogame ? omitUndefined({ slug: match.videogame.slug, name: match.videogame.name }) : undefined,
        league: match.league ? omitUndefined({ name: match.league.name }) : undefined,
        serie: match.serie ? omitUndefined({ full_name: match.serie.full_name }) : undefined,
        opponents,
        marquee: match.marquee,
    })
}

function slimOddsApiIoEvent(event) {
    if (!event || typeof event !== 'object') return event
    return omitUndefined({
        id: event.id,
        home: event.home,
        away: event.away,
        homeTeam: slimTeam(event.homeTeam),
        awayTeam: slimTeam(event.awayTeam),
        home_team: event.home_team,
        away_team: event.away_team,
        homeLogo: event.homeLogo,
        awayLogo: event.awayLogo,
        home_logo: event.home_logo,
        away_logo: event.away_logo,
        participants: Array.isArray(event.participants)
            ? event.participants.slice(0, 2).map(p => omitUndefined({ name: p?.name, logo: p?.logo, image: p?.image }))
            : undefined,
        sport: event.sport,
        sportSlug: event.sportSlug,
        league: typeof event.league === 'object' && event.league ? omitUndefined({ name: event.league.name }) : event.league,
        competition: event.competition,
        region: event.region,
        country: event.country,
        startTime: event.startTime,
        start_time: event.start_time,
        commence_time: event.commence_time,
        date: event.date,
        status: event.status,
        score: event.score,
        odds: event.odds,
        updatedAt: event.updatedAt || event.lastUpdated,
        marquee: event.marquee,
    })
}

function slimOddsApiIoOdds(entry) {
    if (!entry || typeof entry !== 'object') return entry
    const rawBooks = entry.bookmakers
    let bookmakers
    if (rawBooks) {
        const list = Array.isArray(rawBooks) ? rawBooks : Object.values(rawBooks)
        bookmakers = []
        for (const bm of list) {
            const rawMarkets = bm?.markets || bm?.bets || bm?.odds || []
            const markets = (Array.isArray(rawMarkets) ? rawMarkets : Object.values(rawMarkets))
                .filter(market => {
                    const name = String(market?.name || market?.key || market?.market || '').toLowerCase()
                    return !name || /(moneyline|match|winner|1x2|h2h|ml)/.test(name)
                })
                .map(market => omitUndefined({
                    name: market?.name || market?.key || market?.market,
                    outcomes: Array.isArray(market?.outcomes || market?.values || market?.odds)
                        ? (market.outcomes || market.values || market.odds).map(o => omitUndefined({
                            name: o?.name || o?.value || o?.label,
                            price: o?.price ?? o?.odd ?? o?.odds,
                            updatedAt: o?.updatedAt,
                        }))
                        : undefined,
                }))
            if (markets.length) {
                bookmakers.push(omitUndefined({
                    title: bm?.title || bm?.name || bm?.key || bm?.id,
                    updatedAt: bm?.updatedAt || bm?.lastUpdated || bm?.timestamp,
                    markets,
                }))
                if (bookmakers.length >= MAX_BOOKMAKERS_PER_MARKET) break
            }
        }
    }
    return omitUndefined({
        id: entry.id,
        eventId: entry.eventId,
        event_id: entry.event_id,
        event: entry.event?.id ? { id: entry.event.id } : undefined,
        odds: entry.odds,
        prices: entry.prices,
        updatedAt: entry.updatedAt || entry.lastUpdated || entry.timestamp,
        bookmakers,
    })
}

function slimApiFootballFixture(item) {
    if (!item || typeof item !== 'object') return item
    return omitUndefined({
        fixture: item.fixture ? omitUndefined({
            id: item.fixture.id,
            date: item.fixture.date,
            timestamp: item.fixture.timestamp,
            status: item.fixture.status ? omitUndefined({ short: item.fixture.status.short }) : undefined,
        }) : undefined,
        league: item.league ? omitUndefined({
            name: item.league.name,
            country: item.league.country,
        }) : undefined,
        teams: item.teams ? omitUndefined({
            home: item.teams.home ? omitUndefined({ name: item.teams.home.name, logo: item.teams.home.logo }) : undefined,
            away: item.teams.away ? omitUndefined({ name: item.teams.away.name, logo: item.teams.away.logo }) : undefined,
        }) : undefined,
        goals: item.goals ? omitUndefined({ home: item.goals.home, away: item.goals.away }) : undefined,
        marquee: item.marquee,
    })
}

function slimApiFootballOdds(odds, keptFixtureIds) {
    const slimmed = []
    for (const entry of odds) {
        const fixtureId = entry?.fixture?.id || entry?.fixture?.fixture?.id
        if (!fixtureId || (keptFixtureIds && !keptFixtureIds.has(String(fixtureId)))) continue
        const bookmakers = []
        for (const bm of entry?.bookmakers || []) {
            const bet = bm?.bets?.find(item => item?.id === 1 || /match winner|winner|1x2/i.test(item?.name || ''))
            if (!bet) continue
            const values = (bet.values || [])
                .filter(v => ['home', 'away', 'draw'].includes(String(v?.value || '').toLowerCase()))
                .map(v => omitUndefined({ value: v.value, odd: v.odd, updatedAt: v.updatedAt }))
            if (!values.length) continue
            bookmakers.push(omitUndefined({
                name: bm.name || bm.title || bm.key,
                updatedAt: bm.updatedAt,
                bets: [{ id: bet.id ?? 1, name: bet.name || 'Match Winner', values }],
            }))
            if (bookmakers.length >= MAX_BOOKMAKERS_PER_MARKET) break
        }
        if (bookmakers.length) {
            slimmed.push(omitUndefined({
                fixture: { id: fixtureId },
                update: entry.update || entry.updatedAt,
                bookmakers,
            }))
        }
    }
    return slimmed
}

function slimEntityNameLogo(value) {
    if (!value || typeof value !== 'object') return value
    return omitUndefined({
        name: value.name,
        long: value.long,
        medium: value.medium,
        short: value.short,
        displayName: value.displayName,
        logo: value.logo,
        image: value.image,
    })
}

function slimApiSportsMultiSportItem(item) {
    if (!item || typeof item !== 'object') return item
    const homeScore = item.scores?.home?.total ?? item.scores?.home
    const awayScore = item.scores?.away?.total ?? item.scores?.away
    return omitUndefined({
        _gampoApiSport: item._gampoApiSport,
        id: item.id,
        date: item.date,
        status: typeof item.status === 'object' && item.status
            ? omitUndefined({ short: item.status.short, long: item.status.long, status: item.status.status })
            : item.status,
        game: item.game ? omitUndefined({
            id: item.game.id,
            date: item.game.date?.date ? { date: item.game.date.date } : undefined,
            status: typeof item.game.status === 'object' && item.game.status
                ? omitUndefined({ short: item.game.status.short, long: item.game.status.long })
                : item.game.status,
        }) : undefined,
        race: item.race ? omitUndefined({ id: item.race.id, name: item.race.name, date: item.race.date, status: item.race.status }) : undefined,
        fight: item.fight ? omitUndefined({ id: item.fight.id, date: item.fight.date }) : undefined,
        type: item.type,
        league: item.league ? omitUndefined({ name: item.league.name, country: item.league.country }) : undefined,
        competition: typeof item.competition === 'object' && item.competition
            ? omitUndefined({ name: item.competition.name, location: item.competition.location?.country ? { country: item.competition.location.country } : undefined })
            : item.competition,
        championship: item.championship ? omitUndefined({ name: item.championship.name }) : undefined,
        circuit: typeof item.circuit === 'object' && item.circuit ? omitUndefined({ name: item.circuit.name }) : item.circuit,
        country: typeof item.country === 'object' && item.country ? omitUndefined({ name: item.country.name }) : item.country,
        teams: item.teams ? omitUndefined({ home: slimEntityNameLogo(item.teams.home), away: slimEntityNameLogo(item.teams.away) }) : undefined,
        home: slimEntityNameLogo(item.home),
        away: slimEntityNameLogo(item.away),
        homeTeam: slimEntityNameLogo(item.homeTeam),
        awayTeam: slimEntityNameLogo(item.awayTeam),
        fighters: item.fighters ? omitUndefined({ first: slimEntityNameLogo(item.fighters.first), second: slimEntityNameLogo(item.fighters.second) }) : undefined,
        fighter_1: slimEntityNameLogo(item.fighter_1),
        fighter_2: slimEntityNameLogo(item.fighter_2),
        scores: (homeScore !== undefined || awayScore !== undefined) ? omitUndefined({ home: homeScore, away: awayScore }) : undefined,
        score: item.score,
        marquee: item.marquee,
    })
}

async function loadPandaScore(keys, deadline) {
    if (!keys.length) return { matches: [], errors: [], quotas: {}, configured: false }

    const url = new URL('https://api.pandascore.co/matches/upcoming')
    url.searchParams.set('per_page', '100')
    url.searchParams.set('sort', 'begin_at')

    const result = await fetchJsonWithRotatingKeys(keys, {
        label: 'pandascore',
        deadline,
        makeUrl: () => url,
        makeHeaders: key => ({ authorization: `Bearer ${key}` }),
    })

    const matches = Array.isArray(result.data) ? result.data : []
    const filtered = curateTopSportsbookItems(matches, { perSport: MAX_EVENTS_PER_SPORT, minimumVisible: MIN_EVENTS_PER_SPORT, maximumVisible: MAX_VISIBLE_EVENTS })

    return {
        matches: filtered.items.map(slimPandaScoreMatch),
        errors: result.ok ? [] : [result.error],
        quotas: result.quotas || {},
        configured: true,
        marquee: filtered.metrics,
    }
}

async function loadSportsGameOdds(token, deadline) {
    if (!token) return { events: [], errors: [], quotas: {}, configured: false }

    const url = new URL('https://api.sportsgameodds.com/v2/events')
    url.searchParams.set('oddsAvailable', 'true')
    url.searchParams.set('leagueID', SPORTSGAMEODDS_FREE_TIER_LEAGUES)
    url.searchParams.set('oddID', SPORTSGAMEODDS_MAIN_MARKETS)
    url.searchParams.set('includeOpposingOdds', 'true')
    url.searchParams.set('includeAltLines', 'false')
    url.searchParams.set('limit', '60')

    const result = await fetchJson(url, {
        label: 'sportsGameOdds',
        deadline,
        headers: { 'x-api-key': token },
    })

    const data = Array.isArray(result.data?.data)
        ? result.data.data
        : Array.isArray(result.data)
            ? result.data
            : []

    const filtered = curateTopSportsbookItems(data, { perSport: MAX_EVENTS_PER_SPORT, minimumVisible: MIN_EVENTS_PER_SPORT, maximumVisible: MAX_VISIBLE_EVENTS })

    return {
        events: filtered.items.map(slimSportsGameOddsEvent),
        errors: result.ok ? [] : [result.error],
        quotas: result.quotas || {},
        configured: true,
        marquee: filtered.metrics,
    }
}

async function loadOddsApiIo(token, deadline) {
    if (!token) return { events: [], odds: [], errors: [], quotas: {}, configured: false, authRejected: false }

    const errors = []
    const quotas = {}
    const events = []
    let authRejected = false

    const fetchSport = async (sport) => {
        const url = new URL('https://api.odds-api.io/v3/events')
        url.searchParams.set('apiKey', token)
        url.searchParams.set('sport', sport)
        url.searchParams.set('status', 'pending,live')
        url.searchParams.set('limit', String(MAX_EVENTS_PER_SPORT))
        return fetchJson(url, { label: 'oddsApiIo', deadline })
    }

    // Probe the first sport first so an expired/invalid key short-circuits after
    // a single request instead of firing 4 parallel auth failures.
    const firstResult = await fetchSport(ODDS_API_IO_SPORTS[0])
    Object.assign(quotas, firstResult.quotas)
    if (firstResult.ok && Array.isArray(firstResult.data)) {
        events.push(...firstResult.data)
    } else if (!firstResult.ok) {
        if (/auth rejected|returned 40[13]/i.test(firstResult.error || '')) {
            authRejected = true
        }
        errors.push(firstResult.error)
    }

    if (!authRejected && ODDS_API_IO_SPORTS.length > 1) {
        const restResults = await Promise.all(ODDS_API_IO_SPORTS.slice(1).map(fetchSport))
        for (const result of restResults) {
            Object.assign(quotas, result.quotas)
            if (result.ok && Array.isArray(result.data)) {
                events.push(...result.data)
            } else if (!result.ok) {
                if (/auth rejected|returned 40[13]/i.test(result.error || '')) {
                    authRejected = true
                }
                errors.push(result.error)
            }
        }
    }

    const filtered = curateTopSportsbookItems(events, { perSport: MAX_EVENTS_PER_SPORT, minimumVisible: MIN_EVENTS_PER_SPORT, maximumVisible: MAX_VISIBLE_EVENTS })
    const eventIds = filtered.items.map(event => event?.id).filter(Boolean).slice(0, 10)
    let odds = []
    if (!authRejected && eventIds.length) {
        const oddsUrl = new URL('https://api.odds-api.io/v3/odds/multi')
        oddsUrl.searchParams.set('apiKey', token)
        oddsUrl.searchParams.set('eventIds', eventIds.join(','))
        oddsUrl.searchParams.set('bookmakers', ODDS_API_IO_BOOKMAKERS)
        const result = await fetchJson(oddsUrl, { label: 'oddsApiIo', deadline })
        Object.assign(quotas, result.quotas)
        if (result.ok) {
            const rawOdds = Array.isArray(result.data) ? result.data : [result.data].filter(Boolean)
            odds = rawOdds.map(slimOddsApiIoOdds)
        } else {
            errors.push(result.error)
        }
    }

    return { events: filtered.items.map(slimOddsApiIoEvent), odds, errors, quotas, configured: true, authRejected, marquee: filtered.metrics }
}


function isoDateOffset(days = 0) {
    const date = new Date()
    date.setDate(date.getDate() + days)
    return date.toISOString().slice(0, 10)
}

async function loadApiFootball(keys, deadline) {
    if (!keys.length) return { fixtures: [], odds: [], multiSport: [], errors: [], quotas: {}, configured: false }

    const errors = []
    const quotas = {}
    const dates = Array.from({ length: 3 }, (_, index) => isoDateOffset(index))
    const fixtures = []
    const odds = []
    const multiSport = []

    // Fetch all football fixture/odds date slices and multi-sport feeds in parallel
    // to eliminate 6+ sequential upstream round-trips on cold cache fills.
    await Promise.all([
        ...dates.map(async date => {
            const fixturesUrl = new URL('https://v3.football.api-sports.io/fixtures')
            fixturesUrl.searchParams.set('date', date)
            const oddsUrl = new URL('https://v3.football.api-sports.io/odds')
            oddsUrl.searchParams.set('date', date)
            oddsUrl.searchParams.set('bet', '1')

            const [fixturesResult, oddsResult] = await Promise.all([
                fetchJsonWithRotatingKeys(keys, {
                    label: 'apiFootball',
                    deadline,
                    makeUrl: () => fixturesUrl,
                    makeHeaders: key => ({ 'x-apisports-key': key }),
                }),
                fetchJsonWithRotatingKeys(keys, {
                    label: 'apiFootball',
                    deadline,
                    makeUrl: () => oddsUrl,
                    makeHeaders: key => ({ 'x-apisports-key': key }),
                }),
            ])

            Object.assign(quotas, fixturesResult.quotas)
            if (fixturesResult.ok && Array.isArray(fixturesResult.data?.response)) fixtures.push(...fixturesResult.data.response)
            else if (!fixturesResult.ok) errors.push(fixturesResult.error)

            Object.assign(quotas, oddsResult.quotas)
            if (oddsResult.ok && Array.isArray(oddsResult.data?.response)) odds.push(...oddsResult.data.response)
            else if (!oddsResult.ok && !/returned 4(00|04|22)/.test(oddsResult.error || '')) errors.push(oddsResult.error)
        }),
        ...API_SPORTS_MULTI_SPORTS.map(async sport => {
            const scanDates = sport.key === 'formula-1' ? [isoDateOffset(0)] : dates
            let sportCount = 0
            for (const date of scanDates) {
                if (sportCount >= MIN_EVENTS_PER_SPORT) break
                const url = new URL(`https://${sport.host}${sport.path}`)
                if (sport.key === 'formula-1') url.searchParams.set('season', String(new Date().getFullYear()))
                else url.searchParams.set('date', date)
                const result = await fetchJsonWithRotatingKeys(keys, {
                    label: `apiSports-${sport.key}`,
                    deadline,
                    makeUrl: () => url,
                    makeHeaders: key => ({ 'x-apisports-key': key }),
                })
                Object.assign(quotas, result.quotas)
                if (result.ok && Array.isArray(result.data?.response)) {
                    const rows = result.data.response.map(item => ({ ...item, _gampoApiSport: sport.key }))
                    sportCount += rows.length
                    multiSport.push(...rows)
                } else if (!result.ok && !/returned 4(00|04|22)/.test(result.error || '')) {
                    errors.push(result.error)
                }
            }
        }),
    ])

    const filtered = curateTopSportsbookItems(fixtures, { perSport: MAX_EVENTS_PER_SPORT, minimumVisible: MIN_EVENTS_PER_SPORT, maximumVisible: MAX_VISIBLE_EVENTS })
    const multiSportFiltered = curateTopSportsbookItems(multiSport, { perSport: MAX_EVENTS_PER_SPORT, minimumVisible: MIN_EVENTS_PER_SPORT, maximumVisible: MAX_VISIBLE_EVENTS })
    const keptFixtures = filtered.items.slice(0, MAX_VISIBLE_EVENTS).map(slimApiFootballFixture)
    const keptFixtureIds = new Set(keptFixtures.map(item => String(item?.fixture?.id || '')).filter(Boolean))
    const slimmedOdds = slimApiFootballOdds(odds, keptFixtureIds)

    return {
        fixtures: keptFixtures,
        odds: slimmedOdds,
        multiSport: multiSportFiltered.items.slice(0, MAX_VISIBLE_EVENTS).map(slimApiSportsMultiSportItem),
        errors,
        quotas,
        configured: true,
        marquee: mergeMarqueeMetrics(filtered.metrics, multiSportFiltered.metrics),
    }
}

export async function loadProviderFeed(env) {
    const now = Date.now()
    if (cachedFeed && now - cachedFeed.ts < CACHE_TTL_MS) return { ...cachedFeed.value, cached: true }
    if (pendingFeed) return pendingFeed

    pendingFeed = aggregateProviderFeed(env, performance.now() + FEED_TIMEOUT_MS)
    try {
        const value = await pendingFeed
        cachedFeed = { ts: now, value }
        return value
    } finally {
        pendingFeed = null
    }
}

async function aggregateProviderFeed(env, deadline) {
    const tokens = {
        sportsGameOdds: envValue(env, ['SPORTSGAMEODDS_TOKEN', 'SportsGameOdds_token', 'sportsGameOdds_token']),
        pandascore: envValues(env, ['PANDASCORE_TOKEN', 'pandascore_token']),
        oddsApiIo: envValue(env, ['ODDS_API_IO_TOKEN', 'odds-api_token', 'ODDS_API_TOKEN']),
        apiFootball: envValues(env, ['API_FOOTBALL_TOKEN', 'api-football_token']),
    }

    const [sportsGameOdds, pandascore, oddsApiIo, apiFootball] = await Promise.all([
        loadSportsGameOdds(tokens.sportsGameOdds, deadline),
        loadPandaScore(tokens.pandascore, deadline),
        loadOddsApiIo(tokens.oddsApiIo, deadline),
        loadApiFootball(tokens.apiFootball, deadline),
    ])

    const hasHealthyPrimaryEvents = (
        sportsGameOdds.events.length
        + pandascore.matches.length
        + apiFootball.fixtures.length
        + apiFootball.multiSport.length
    ) > 0
    const oddsApiIoPublicErrors = oddsApiIo.authRejected && hasHealthyPrimaryEvents ? [] : oddsApiIo.errors

    return {
        generatedAt: new Date().toISOString(),
        cached: false,
        sources: {
            sportsGameOdds: {
                configured: sportsGameOdds.configured,
                eventCount: sportsGameOdds.events.length,
                primary: true,
                marquee: sportsGameOdds.marquee,
            },
            pandascore: {
                configured: pandascore.configured,
                eventCount: pandascore.matches.length,
                marquee: pandascore.marquee,
            },
            oddsApiIo: {
                configured: oddsApiIo.configured,
                ...(oddsApiIo.authRejected ? { authRejected: true } : {}),
                eventCount: oddsApiIo.events.length,
                oddsCount: oddsApiIo.odds.length,
                marquee: oddsApiIo.marquee,
            },
            apiFootball: {
                configured: apiFootball.configured,
                eventCount: apiFootball.fixtures.length,
                multiSportCount: apiFootball.multiSport.length,
                oddsCount: apiFootball.odds.length,
                marquee: apiFootball.marquee,
            },
        },
        marquee: mergeMarqueeMetrics(
            sportsGameOdds.marquee,
            pandascore.marquee,
            oddsApiIo.marquee,
            apiFootball.marquee,
        ),
        sportsGameOdds: { events: sportsGameOdds.events },
        pandascore: { matches: pandascore.matches },
        oddsApiIo: { events: oddsApiIo.events, odds: oddsApiIo.odds },
        apiFootball: { fixtures: apiFootball.fixtures, odds: apiFootball.odds, multiSport: apiFootball.multiSport },
        quotas: {
            ...sportsGameOdds.quotas,
            ...pandascore.quotas,
            ...oddsApiIo.quotas,
            ...apiFootball.quotas,
        },
        errors: [
            ...sportsGameOdds.errors,
            ...pandascore.errors,
            ...oddsApiIoPublicErrors,
            ...apiFootball.errors,
        ].filter(Boolean),
    }
}

function sendJson(res, status, value) {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(value))
}

export function sportsbookProviderProxy(env) {
    return {
        name: 'gampo-sportsbook-provider-proxy',
        configureServer(server) {
            server.middlewares.use('/api/sportsbook/free-feed', async (req, res) => {
                if (req.method !== 'GET') {
                    sendJson(res, 405, { errors: ['method not allowed'] })
                    return
                }

                try {
                    sendJson(res, 200, await loadProviderFeed(env))
                } catch {
                    sendJson(res, 502, { errors: ['sportsbook provider proxy failed'] })
                }
            })
        },
    }
}
