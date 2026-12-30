const RARITY_COLORS = {
    contraband: '#ff5d67',
    covert: '#ff5874',
    classified: '#d76cff',
    restricted: '#8b63ff',
    milspec: '#4a9eff',
    industrial: '#55d8a6',
    consumer: '#9caec2',
    '★': '#f6c84c',
    rare: '#f6c84c',
}

function hashText(value) {
    let hash = 2166136261
    for (const char of String(value || '')) {
        hash ^= char.charCodeAt(0)
        hash = Math.imul(hash, 16777619)
    }
    return hash >>> 0
}

function escapeXml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

/** Return a stable weapon-class label used by the unavailable-art crest. */
function classifyArtwork(alt, kind) {
    const value = `${kind || ''} ${alt || ''}`.toLowerCase()
    const hint = String(kind || '').toLowerCase()
    if (/^\s*(crate|case|package|capsule|souvenir|container|box)\b/.test(hint)) return 'crate'
    if (/glove|hand wrap|handwrap/.test(value)) return 'glove'
    if (/knife|karambit|butterfly|bayonet|m9|talon|skeleton|huntsman|flip|gut|dagger|bowie|★/.test(value)) return 'knife'
    if (/ak-?47|m4a4|m4a1|awp|aug|sg 553|famas|galil|ssg|scar|g3sg1|rifle|sniper/.test(value)) return 'rifle'
    if (/p90|mp9|mp7|mac-10|ump|pp-bizon|nova|xm1014|mag-7|negev|m249|smg|shotgun|heavy/.test(value)) return 'compact'
    if (/desert eagle|usp-?s|glock-18|p250|five-?seven|tec-?9|cz75|p2000|r8|dual berettas|pistol/.test(value)) return 'pistol'
    if (/crate|package|capsule|souvenir|container|box/.test(value) || /\bcase\b/.test(value)) return 'crate'
    return 'crest'
}

function accentFor(rarity, seed) {
    const hint = String(rarity || '').toLowerCase()
    const match = Object.entries(RARITY_COLORS).find(([name]) => hint.includes(name))
    if (match) return match[1]
    const defaults = ['#62d8ff', '#74f0b0', '#b9a7ff', '#ffcf69']
    return defaults[seed % defaults.length]
}

function iconFor(type, accent) {
    const stroke = `stroke="${accent}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"`
    if (type === 'knife') return `<path d="M73 127c27-26 58-44 112-53-21 29-48 52-84 63l-28 5z" ${stroke}/><path d="M71 128l-19 17 24-7 14 8" ${stroke}/>`
    if (type === 'glove') return `<path d="M91 144c-9-14-9-29-3-54l4-26c1-7 11-7 12 1l1 19 5-35c1-8 11-8 12 1l1 34 6-29c1-7 11-7 12 1l-1 31 7-22c2-7 12-5 12 3l-4 31 12-15c5-6 13 2 9 8l-17 30c-7 12-18 19-34 20z" ${stroke}/>`
    if (type === 'pistol') return `<path d="M65 101h101l29 13-6 16-47 1-9 32-22-2 3-33-49-7z" ${stroke}/><path d="M170 103l26 11" ${stroke}/>`
    if (type === 'rifle' || type === 'compact') return `<path d="M45 124l40-19 35 6 27-13 56 4 23 11 38 3-4 15-60 3-22 16-42-3-23 12-33-5z" ${stroke}/><path d="M175 102l8-24h30l7 25" ${stroke}/>`
    if (type === 'crate') return `<path d="M64 77l96-28 96 28v84l-96 27-96-27z" ${stroke}/><path d="M64 77l96 27 96-27M160 104v84" ${stroke}/>`
    return `<path d="M160 63l53 20v40c0 31-20 54-53 67-33-13-53-36-53-67V83z" ${stroke}/><path d="M160 86v66M127 119h66" ${stroke}/>`
}

/** Build a compact, deterministic SVG crest for unavailable case art. */
export function buildCaseArtSvgDataUri({ alt = '', rarity = '', kind = '' } = {}) {
    const seed = hashText(`${kind}|${alt}`)
    const accent = accentFor(rarity, seed)
    const type = classifyArtwork(alt, kind)
    const id = `case-art-${seed.toString(36)}`
    const label = escapeXml(alt || 'Case artwork')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220" role="img" aria-label="${label} artwork"><defs><linearGradient id="${id}-bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#172435"/><stop offset=".5" stop-color="#0b1422"/><stop offset="1" stop-color="#050a12"/></linearGradient><linearGradient id="${id}-metal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#d8e4f0" stop-opacity=".9"/><stop offset=".22" stop-color="${accent}"/><stop offset=".55" stop-color="#26384d"/><stop offset="1" stop-color="#0c1522"/></linearGradient><radialGradient id="${id}-glow"><stop stop-color="${accent}" stop-opacity=".45"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient><filter id="${id}-shadow" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#000" flood-opacity=".7"/></filter></defs><rect width="320" height="220" rx="18" fill="url(#${id}-bg)"/><circle cx="160" cy="108" r="104" fill="url(#${id}-glow)" opacity=".6"/><path d="M18 24h284M18 196h284" stroke="#fff" stroke-opacity=".08"/><g filter="url(#${id}-shadow)"><path d="M160 27l87 33v57c0 56-35 87-87 104-52-17-87-48-87-104V60z" fill="url(#${id}-metal)" stroke="#dce8f5" stroke-opacity=".78" stroke-width="3"/><path d="M160 46l67 26v45c0 42-25 66-67 81-42-15-67-39-67-81V72z" fill="#08111f" stroke="${accent}" stroke-opacity=".8" stroke-width="2"/><path d="M160 57v126" stroke="#fff" stroke-opacity=".12" stroke-width="2"/>${iconFor(type, accent)}<path d="M94 190h132" stroke="${accent}" stroke-opacity=".7" stroke-width="3" stroke-linecap="round"/></g><text x="160" y="211" text-anchor="middle" fill="#d9e6f2" fill-opacity=".72" font-size="9" font-family="Arial,sans-serif" letter-spacing="2">ARTWORK UNAVAILABLE</text></svg>`
    return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export function classifyCaseArt(alt, kind) {
    return classifyArtwork(alt, kind)
}
