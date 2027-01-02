const CACHE_NAME = 'gampo-shell-v215'
const CACHE_PREFIX = 'gampo-shell-'
const STATIC_ASSET_EXT_RE = /\.(?:webp|png|svg|woff2|ogg|mp3)$/i
const STATIC_ASSET_PREFIXES = ['/assets/', '/images/']

function isStaticAssetPath(pathname) {
  if (STATIC_ASSET_EXT_RE.test(pathname)) return true
  return STATIC_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

function isNavigationOrHtml(request) {
  if (request.mode === 'navigate') return true
  const accept = request.headers.get('accept') || ''
  return accept.includes('text/html')
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  let url
  try {
    url = new URL(request.url)
  } catch {
    return
  }

  // Same-origin only; never cache cross-origin or /api/ requests.
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  if (url.pathname === '/sw.js') return

  if (isNavigationOrHtml(request)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone()
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(request, copy))
                .catch(() => {}),
            )
          }
          return response
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME)
          const cached = (await cache.match(request)) || (await cache.match('/'))
          if (cached) return cached
          return new Response('Offline', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        }),
    )
    return
  }

  if (isStaticAssetPath(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request)
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') {
              cache.put(request, response.clone()).catch(() => {})
            }
            return response
          })
          .catch(() => null)

        if (cached) {
          event.waitUntil(networkPromise)
          return cached
        }

        const networkResponse = await networkPromise
        if (networkResponse) return networkResponse
        return new Response('', { status: 504, statusText: 'Gateway Timeout' })
      }),
    )
  }
})
