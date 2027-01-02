const CACHE_HEADERS = {
    'cache-control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400',
    'x-content-type-options': 'nosniff',
}

const UPSTREAM_TIMEOUT_MS = 8000

const UPSTREAM_HEADERS = {
    accept: 'image/webp,image/png,image/*;q=0.8',
    'user-agent': 'Mozilla/5.0 (compatible; GampoCaseArt/1.0; +https://github.com/Kohnnn/gampo)',
}

const STEAM_ECONOMY_HOSTS = new Set([
    'steamcommunity-a.akamaihd.net',
    'community.fastly.steamstatic.com',
    'community.akamai.steamstatic.com',
])

const ALLOWED_HOSTS = new Set([
    ...STEAM_ECONOMY_HOSTS,
    'steamcdn-a.akamaihd.net',
    'raw.githubusercontent.com',
])

function requestedUrl(req) {
    const queryValue = req?.query?.u
    if (typeof queryValue === 'string') return queryValue
    if (Array.isArray(queryValue) && typeof queryValue[0] === 'string') return queryValue[0]
    try {
        const url = new URL(req?.url || '', 'http://localhost')
        return url.searchParams.get('u') || ''
    } catch {
        return ''
    }
}

function isAllowedUrl(value) {
    let parsed
    try {
        parsed = new URL(value)
    } catch {
        return null
    }
    const host = parsed.hostname.toLowerCase()
    if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(host) || parsed.username || parsed.password) return null
    const pathname = parsed.pathname
    const allowedPath = STEAM_ECONOMY_HOSTS.has(host)
        ? pathname.startsWith('/economy/image/')
        : host === 'steamcdn-a.akamaihd.net'
            ? pathname.startsWith('/apps/730/')
            : pathname.startsWith('/ByMykel/')
    return allowedPath ? parsed : null
}

function economyCandidates(parsed) {
    const host = parsed.hostname.toLowerCase()
    if (!STEAM_ECONOMY_HOSTS.has(host)) return [parsed.toString()]
    const normalized = new URL(parsed.toString())
    if (host === 'community.akamai.steamstatic.com') {
        normalized.hostname = 'steamcommunity-a.akamaihd.net'
    }
    // Steam's economy endpoint accepts this thumbnail suffix. Preserve URLs
    // which already request a size, and keep the original as a 404 fallback.
    const hasSizeSuffix = /\/\d+(?:fx|x)\d+f?(?:\/)?$/i.test(normalized.pathname)
    if (hasSizeSuffix) return [normalized.toString()]
    const sized = new URL(normalized.toString())
    sized.pathname = `${sized.pathname.replace(/\/$/, '')}/360fx360f`
    return [sized.toString(), normalized.toString()]
}

function sleep(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds))
}

async function fetchWithTimeout(url, fetchImpl) {
    if (typeof fetchImpl !== 'function') throw new Error('fetch unavailable')
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    let timeoutId
    const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
            controller?.abort()
            reject(new Error('upstream image timeout'))
        }, UPSTREAM_TIMEOUT_MS)
    })
    try {
        return await Promise.race([
            fetchImpl(url, {
                method: 'GET',
                headers: UPSTREAM_HEADERS,
                ...(controller ? { signal: controller.signal } : {}),
            }),
            timeout,
        ])
    } finally {
        clearTimeout(timeoutId)
    }
}

async function fetchWithRetry(url, fetchImpl) {
    let response = await fetchWithTimeout(url, fetchImpl)
    if (response && (response.status === 429 || response.status === 503)) {
        await sleep(300 + Math.floor(Math.random() * 101))
        response = await fetchWithTimeout(url, fetchImpl)
    }
    return response
}

function sendBuffer(res, status, contentType, body) {
    const headers = { ...CACHE_HEADERS, 'content-type': contentType }
    if (res && typeof res.status === 'function') {
        const response = res.status(status)
        if (typeof response.set === 'function') response.set(headers)
        else if (typeof response.setHeader === 'function') Object.entries(headers).forEach(([key, value]) => response.setHeader(key, value))
        if (typeof response.end === 'function') response.end(body)
        else if (typeof response.send === 'function') response.send(body)
        return undefined
    }
    if (res) {
        res.statusCode = status
        if (typeof res.setHeader === 'function') Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value))
        if (typeof res.end === 'function') res.end(body)
        return undefined
    }
    return new Response(body, { status, headers })
}

function sendError(res, status, message) {
    const headers = { ...CACHE_HEADERS, 'content-type': 'application/json; charset=utf-8' }
    const body = JSON.stringify({ error: message })
    if (res && typeof res.status === 'function') {
        const response = res.status(status)
        if (typeof response.set === 'function') response.set(headers)
        else if (typeof response.setHeader === 'function') Object.entries(headers).forEach(([key, value]) => response.setHeader(key, value))
        if (typeof response.json === 'function') response.json({ error: message })
        else if (typeof response.end === 'function') response.end(body)
        return undefined
    }
    if (res) {
        res.statusCode = status
        if (typeof res.setHeader === 'function') Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value))
        if (typeof res.end === 'function') res.end(body)
        return undefined
    }
    return new Response(body, { status, headers })
}

export function createImageProxyHandler({ fetchImpl = globalThis.fetch } = {}) {
    return async function imageProxyHandler(req, res) {
        if ((req?.method || 'GET').toUpperCase() !== 'GET') return sendError(res, 405, 'method not allowed')
        const parsed = isAllowedUrl(requestedUrl(req))
        if (!parsed) return sendError(res, 400, 'unsupported image URL')

        try {
            let response = null
            const candidates = economyCandidates(parsed)
            for (const candidate of candidates) {
                response = await fetchWithRetry(candidate, fetchImpl)
                if (response?.status !== 404 || candidate === candidates.at(-1)) break
            }
            const status = Number(response?.status)
            const failed = !response || response.ok === false || (Number.isFinite(status) && (status < 200 || status >= 300))
            if (failed) return sendError(res, response?.status === 404 ? 404 : 502, 'upstream image unavailable')
            const contentTypeHeader = response.headers?.get?.('content-type')
                || response.headers?.['content-type']
                || response.headers?.['Content-Type']
                || ''
            const contentType = String(contentTypeHeader).split(';', 1)[0].trim().toLowerCase()
            if (!contentType.startsWith('image/')) return sendError(res, 502, 'upstream response was not an image')
            const body = Buffer.from(await response.arrayBuffer())
            return sendBuffer(res, 200, contentType, body)
        } catch {
            return sendError(res, 502, 'upstream image unavailable')
        }
    }
}

export const config = { runtime: 'nodejs' }
export default createImageProxyHandler()
