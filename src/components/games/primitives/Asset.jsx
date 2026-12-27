// Lightweight asset primitive that prefers a generated PNG and falls back gracefully.
// Usage: <Asset src="/assets/games/cards/card-back.png" alt="" fallback={<div className="card-back-css" />} />

import { useEffect, useState } from 'react'
import { resolveImage } from '../../../utils/assetPaths'

const cache = new Map() // src -> 'ok' | 'missing'

export default function Asset({ src, alt = '', fallback = null, className = '', style }) {
    // Resolve before the cache lookup so a legacy literal and its optimized
    // sibling share one cache entry, and let native <img loading="lazy">
    // report load/error directly instead of eagerly probing with `new Image()`.
    const resolved = resolveImage(src)
    const [status, setStatus] = useState(() => cache.get(resolved) || 'unknown')

    useEffect(() => {
        setStatus(cache.get(resolved) || 'unknown')
    }, [resolved])

    if (!resolved || status === 'missing') return fallback
    return (
        <img
            src={resolved}
            alt={alt}
            className={className}
            style={style}
            loading="lazy"
            decoding="async"
            onLoad={() => {
                cache.set(resolved, 'ok')
                if (status !== 'ok') setStatus('ok')
            }}
            onError={() => {
                cache.set(resolved, 'missing')
                setStatus('missing')
            }}
        />
    )
}
