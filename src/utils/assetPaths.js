// Runtime asset-path resolver.
//
// The application references `public/` assets by literal path (for example
// `/assets/games/backdrops/backdrop-felt-navy.png`). Those files are served
// verbatim, so Vite never sees them and cannot rewrite them at build time.
//
// `scripts/optimizeAssets.mjs --prune` instead rewrites the asset tree itself:
// it emits WebP/Ogg siblings, records the mapping in
// `assetFormats.generated.js`, and deletes the superseded originals. This module
// applies that mapping at runtime so the 440-odd legacy references in the
// codebase keep resolving without being edited.
//
// Because the originals are pruned, the mapping is unconditional — there is no
// capability probe and no fallback file. Both target formats are supported by
// every browser this project targets (WebP: Chrome 32+, Firefox 65+,
// Safari 14+; Ogg Vorbis: universal), and the app already requires the Web Audio
// API, which is a strictly narrower constraint than either codec.

import { IMAGE_FORMATS, AUDIO_FORMATS, modernImage, modernAudio } from '../data/assetFormats.generated'

export { modernImage, modernAudio }

/**
 * Resolve an image path to the asset that actually ships.
 *
 * Non-string, empty, absolute-URL, and `data:`/`blob:` inputs pass through
 * untouched, so this is safe to apply unconditionally to user- or
 * config-supplied values.
 */
export function resolveImage(src) {
    if (typeof src !== 'string' || src === '') return src
    if (/^(data:|https?:|blob:)/.test(src)) return src
    return IMAGE_FORMATS[src] || src
}

/** Resolve an audio path to the asset that actually ships. */
export function resolveAudio(src) {
    if (typeof src !== 'string' || src === '') return src
    if (/^(data:|https?:|blob:)/.test(src)) return src
    return AUDIO_FORMATS[src] || src
}

const GENERATED_COVER_RE = /^(\/images\/covers\/generated\/[a-z0-9_-]+)\.webp$/i

/**
 * Resolve responsive thumbnail sources for generated lobby cover art.
 * Lobby cards render at ~196-240 CSS px, so 360w/480w thumbnails keep images
 * crisp up to 2x DPR while slashing decoded megapixels and transfer size.
 */
export function resolveCoverSources(src) {
    const resolved = resolveImage(src)
    if (typeof resolved !== 'string' || resolved === '') {
        return { src: resolved, srcSet: undefined, sizes: undefined }
    }
    const match = GENERATED_COVER_RE.exec(resolved)
    if (!match) {
        return { src: resolved, srcSet: undefined, sizes: undefined }
    }
    const stem = match[1]
    const w360 = `${stem}-360w.webp`
    const w480 = `${stem}-480w.webp`
    return {
        src: w360,
        srcSet: `${w360} 360w, ${w480} 480w`,
        sizes: '(max-width: 640px) 46vw, 240px',
    }
}
