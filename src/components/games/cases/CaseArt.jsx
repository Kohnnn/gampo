import { useState } from 'react'

/** @param {Omit<import('react').ComponentPropsWithoutRef<'img'>, 'src'> & {src?: string | null}} props */
export default function CaseArt({ src, alt = '', className = '', style, loading = 'lazy', ...rest }) {
    // Keyed by source, not a bare boolean: the selected-case slot reuses this
    // component as `activeCase` changes, and a sticky flag would let one broken
    // image permanently mask every later valid one.
    const [failedSrc, setFailedSrc] = useState(null)
    const failed = failedSrc !== null && failedSrc === src
    // The manifest may contain legacy Steam CDN URLs. They are unavailable in
    // the simulator's offline/static runtime and attempting them creates a
    // console error for every visible tile before the existing fallback can
    // render. Treat those remote URLs as unavailable up front so the artwork
    // placeholder is deterministic and the page stays quiet.
    const remoteUnavailable = typeof src === 'string' && /^https?:\/\//i.test(src)
    const artClass = `cases-art ${className}`.trim()
    if (failed || remoteUnavailable || !src) {
        return (
            <span
                className={`${artClass} cases-art-fallback`}
                style={style}
                role={alt ? 'img' : undefined}
                aria-label={alt ? `${alt} (artwork unavailable)` : undefined}
                aria-hidden={alt ? undefined : true}
                data-case-art-fallback="true"
            >
                {(alt || '?').slice(0, 1).toUpperCase()}
            </span>
        )
    }
    return (
        <img
            src={src}
            alt={alt}
            className={artClass}
            style={style}
            loading={loading}
            decoding="async"
            onError={() => setFailedSrc(src)}
            data-case-art="true"
            {...rest}
        />
    )
}
