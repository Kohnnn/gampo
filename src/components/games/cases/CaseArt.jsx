import { useState } from 'react'
import { buildCaseArtSvgDataUri, classifyCaseArt } from './caseArtSvg'

function isProxyableImage(source) {
    if (!source || typeof source !== 'string') return false
    try {
        const url = new URL(source)
        if (url.protocol !== 'https:') return false
        const host = url.hostname.toLowerCase()
        return host === 'community.akamai.steamstatic.com' || host.endsWith('.akamaihd.net')
    } catch {
        return false
    }
}

function imageRequestSource(source) {
    return isProxyableImage(source) ? `/api/cases/img?u=${encodeURIComponent(source)}` : source
}

/** @param {Omit<import('react').ComponentPropsWithoutRef<'img'>, 'src'> & {src?: string | null, rarity?: string, kind?: string, category?: string}} props */
export default function CaseArt({ src, alt = '', className = '', style, loading = 'lazy', rarity = '', kind = '', category = '', onLoad, onError, ...rest }) {
    // Failure is keyed by the original source. Proxy errors get one direct retry,
    // then the same unavailable-art crest used for an actual direct failure.
    const [failedSrc, setFailedSrc] = useState(null)
    const proxiedSrc = imageRequestSource(src)
    const usesProxy = Boolean(src) && proxiedSrc !== src
    const directRetry = usesProxy && failedSrc === src
    const failed = !src || (!usesProxy && failedSrc === `${src}::direct`) || (usesProxy && failedSrc === `${src}::direct`)
    const displaySrc = directRetry ? src : proxiedSrc
    const artClass = `cases-art ${className}`.trim()
    if (failed) {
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
            {...rest}
            src={displaySrc}
            alt={alt}
            className={`${artClass} ${failedSrc === `${src}::loaded` ? 'cases-art-loaded' : 'cases-art-loading'}`.trim()}
            style={style}
            loading={loading}
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={event => {
                const target = event?.currentTarget
                if (target && typeof target.naturalWidth === 'number' && target.naturalWidth === 0) {
                    setFailedSrc(usesProxy && !directRetry ? src : `${src}::direct`)
                    return
                }
                setFailedSrc(`${src}::loaded`)
                if (target?.classList) {
                    target.classList.remove('cases-art-loading')
                    target.classList.add('cases-art-loaded')
                }
                onLoad?.(event)
            }}
            onError={event => {
                setFailedSrc(usesProxy && !directRetry ? src : `${src}::direct`)
                onError?.(event)
            }}
            data-case-art="true"
            data-case-art-proxy={usesProxy ? 'true' : undefined}
            data-case-art-state={failedSrc === `${src}::loaded` ? 'loaded' : 'loading'}
        />
    )
}
