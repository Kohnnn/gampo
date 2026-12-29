import { useState } from 'react'
import { buildCaseArtSvgDataUri, classifyCaseArt } from './caseArtSvg'

/** @param {Omit<import('react').ComponentPropsWithoutRef<'img'>, 'src'> & {src?: string | null, rarity?: string, kind?: string, category?: string}} props */
export default function CaseArt({ src, alt = '', className = '', style, loading = 'lazy', rarity = '', kind = '', category = '', ...rest }) {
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
        const kindHint = String(kind || '').trim().toLowerCase()
        const categoryHint = String(category || '').trim().toLowerCase()
        const isCaseHint = /^(?:(?:weapon|glove|knife)\s+)?case$|^(?:souvenir\s+)?package$|^(?:sticker\s+)?capsule$|^(?:music\s+kit\s+)?box$|^crate$/.test(kindHint)
            || /^(?:souvenir|stickers|autographs|music)$/.test(categoryHint) && !/\b(ak-?47|m4a4|m4a1|awp|p250|glock|usp|p90|mp9|knife|glove)\b/.test(kindHint)
        const artKind = isCaseHint ? `crate ${kind || category}` : (kind || category || classifyCaseArt(alt, kind || category))
        const generatedStyle = style === undefined
            ? {
                backgroundImage: `url("${buildCaseArtSvgDataUri({ alt, rarity, kind: artKind })}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                backgroundRepeat: 'no-repeat',
            }
            : style
        return (
            <span
                className={`${artClass} cases-art-fallback`}
                style={generatedStyle}
                role={alt ? 'img' : undefined}
                aria-label={alt ? `${alt} (artwork unavailable)` : undefined}
                aria-hidden={alt ? undefined : true}
                data-case-art-fallback="true"
                data-case-art-kind={artKind}
                data-case-art-svg="procedural"
            >
                {alt ? alt.slice(0, 1).toUpperCase() : ''}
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
