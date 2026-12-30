const CACHE_TTL_MS = 10 * 60 * 1000

const baseHeaders = {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
}

let priceCache = null
let inFlight = null

function configuredProvider(env) {
    const cs2capToken = env?.CS2CAP_TOKEN || env?.cs2cap_token
    if (cs2capToken) return { source: 'cs2cap', token: cs2capToken, url: 'https://api.cs2c.app/v1/items' }
    const csmarketToken = env?.CSMARKETAPI_TOKEN || env?.csmarketapi_token
    if (csmarketToken) return { source: 'csmarketapi', token: csmarketToken, url: 'https://api.csmarketapi.com/v1/items/' }
    return null
}

function finitePrice(...values) {
    for (const value of values) {
        const number = Number(value)
        if (Number.isFinite(number) && number >= 0) return number
    }
    return null
}

function priceFromRecord(record) {
    if (!record || typeof record !== 'object') return null
    const nested = record.prices || record.price_data || record.market || record.csmarket || record.csMarket
    const directPrice = record.price && typeof record.price === 'object' ? record.price : null
    return finitePrice(
        record.price,
        record.price_usd,
        record.priceUsd,
        record.usd,
        record.value,
        record.lowest_price,
        record.lowestPrice,
        record.min_price,
        record.minPrice,
        record.median_price,
        record.medianPrice,
        record.mean_price,
        record.meanPrice,
        nested?.price,
        directPrice?.usd,
        directPrice?.value,
        directPrice?.price,
        directPrice?.amount,
        nested?.price_usd,
        nested?.usd,
        nested?.value,
        nested?.lowest_price,
        nested?.lowestPrice,
        nested?.min_price,
        nested?.minPrice,
        nested?.median_price,
        nested?.medianPrice,
    )
}

function itemName(record, fallback) {
    if (!record || typeof record !== 'object') return String(fallback || '').trim()
    return String(
        record.market_hash_name
        || record.marketHashName
        || record.market_name
        || record.name
        || record.item_name
        || record.itemName
        || record.id
        || fallback
        || '',
    ).trim()
}

function normalizePrices(payload) {
    const source = payload?.data && typeof payload.data === 'object' && !Array.isArray(payload.data) && (payload.data.items || payload.data.results)
        ? payload.data
        : payload
    const candidates = Array.isArray(source)
        ? source
        : Array.isArray(source?.items)
            ? source.items
            : Array.isArray(source?.data)
                ? source.data
                : Array.isArray(source?.results)
                    ? source.results
                    : source?.items && typeof source.items === 'object'
                        ? Object.entries(source.items).map(([key, value]) => ({ key, ...(value && typeof value === 'object' ? value : { price: value }) }))
                        : source?.data && typeof source.data === 'object'
                            ? Object.entries(source.data).map(([key, value]) => ({ key, ...(value && typeof value === 'object' ? value : { price: value }) }))
                            : source && typeof source === 'object'
                                ? Object.entries(source).map(([key, value]) => ({ key, ...(value && typeof value === 'object' ? value : { price: value }) }))
                                : []
    const items = {}
    for (const record of candidates) {
        const name = itemName(record, record?.key)
        const price = priceFromRecord(record)
        if (!name || price === null) continue
        const currency = String(record?.currency || record?.currency_code || record?.currencyCode || 'USD').toUpperCase()
        items[name] = {
            price: Math.round(price * 100) / 100,
            value: Math.round(price * 100) / 100,
            marketPriceUsd: Math.round(price * 100) / 100,
            currency,
        }
    }
    return items
}

function catalogSnapshot(now) {
    return { source: 'catalog', updatedAt: new Date(now()).toISOString(), items: {} }
}

function sendJson(res, status, payload, headers = baseHeaders) {
    if (typeof res.status === 'function') {
        const response = res.status(status)
        if (typeof response.set === 'function') response.set(headers)
        else if (typeof response.setHeader === 'function') Object.entries(headers).forEach(([key, value]) => response.setHeader(key, value))
        response.json(payload)
        return
    }
    res.statusCode = status
    if (typeof res.setHeader === 'function') Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value))
    res.end(JSON.stringify(payload))
}

async function loadPrices({ provider, fetchImpl, now }) {
    const response = await fetchImpl(provider.url, {
        method: 'GET',
        headers: {
            accept: 'application/json',
            authorization: `Bearer ${provider.token}`,
            'x-api-key': provider.token,
        },
    })
    if (!response || !response.ok) throw new Error(`price provider returned ${response?.status || 'no response'}`)
    const payload = await response.json()
    return {
        source: provider.source,
        updatedAt: new Date(now()).toISOString(),
        items: normalizePrices(payload),
    }
}

export function createPricesHandler({ fetchImpl = globalThis.fetch, env = process.env, now = Date.now } = {}) {
    return async function pricesHandler(req, res) {
        const method = req?.method || 'GET'
        if (method !== 'GET') {
            if (res && typeof res.status === 'function') {
                sendJson(res, 405, { error: 'method not allowed' }, { ...baseHeaders, allow: 'GET' })
                return undefined
            }
            return new Response(JSON.stringify({ error: 'method not allowed' }), { status: 405, headers: { ...baseHeaders, allow: 'GET' } })
        }

        const provider = configuredProvider(env)
        const currentTime = now()
        if (!provider) {
            const snapshot = catalogSnapshot(now)
            if (res && (typeof res.status === 'function' || typeof res.end === 'function')) {
                sendJson(res, 200, snapshot)
                return undefined
            }
            return new Response(JSON.stringify(snapshot), { status: 200, headers: baseHeaders })
        }

        if (priceCache && priceCache.source === provider.source && currentTime - priceCache.cachedAt < CACHE_TTL_MS) {
            if (res && (typeof res.status === 'function' || typeof res.end === 'function')) {
                sendJson(res, 200, priceCache.payload)
                return undefined
            }
            return new Response(JSON.stringify(priceCache.payload), { status: 200, headers: baseHeaders })
        }

        try {
            if (!inFlight) inFlight = loadPrices({ provider, fetchImpl, now }).finally(() => { inFlight = null })
            const payload = await inFlight
            priceCache = { source: provider.source, cachedAt: now(), payload }
            if (res && (typeof res.status === 'function' || typeof res.end === 'function')) {
                sendJson(res, 200, payload)
                return undefined
            }
            return new Response(JSON.stringify(payload), { status: 200, headers: baseHeaders })
        } catch {
            const snapshot = catalogSnapshot(now)
            if (res && (typeof res.status === 'function' || typeof res.end === 'function')) {
                sendJson(res, 200, snapshot)
                return undefined
            }
            return new Response(JSON.stringify(snapshot), { status: 200, headers: baseHeaders })
        }
    }
}

export const config = { runtime: 'nodejs' }
export default createPricesHandler()
