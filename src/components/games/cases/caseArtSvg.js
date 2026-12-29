const PALETTES = [
    ['#62d8ff', '#144b7d', '#071a31', '#c9f5ff'],
    ['#ffcf69', '#8e4e16', '#2d1509', '#fff0af'],
    ['#f58cff', '#6a286e', '#241334', '#ffe1ff'],
    ['#74f0b0', '#16664b', '#08251f', '#d4ffe9'],
    ['#ff7c6e', '#7d2630', '#2a1018', '#ffd7cc'],
    ['#b9a7ff', '#3f2e82', '#161632', '#ece5ff'],
]

const RARITY_COLORS = {
    contraband: '#ff6b73',
    '★': '#ffcf69',
    covert: '#f58cff',
    classified: '#b9a7ff',
    restricted: '#74a7ff',
    milspec: '#62d8ff',
    industrial: '#74f0b0',
    consumer: '#a9b8c7',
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

function classifyArtwork(alt, kind) {
    const value = `${kind || ''} ${alt || ''}`.toLowerCase()
    const hint = String(kind || '').toLowerCase()
    // Explicit case hints win, while a finish such as AK-47 | Case Hardened
    // remains a rifle because it does not start with a crate hint.
    if (/^\s*(crate|case|package|capsule|souvenir|container|box)\b/.test(hint)) return 'crate'
    if (/glove|hand wrap|handwrap/.test(value)) return 'glove'
    if (/knife|karambit|butterfly|bayonet|m9|talon|skeleton|huntsman|flip|gut|dagger|bowie|★/.test(value)) return 'knife'
    if (/ak-?47|m4a4|m4a1|awp|aug|sg 553|famas|galil|ssg|scar|g3sg1|rifle|sniper/.test(value)) return 'rifle'
    if (/p90|mp9|mp7|mac-10|ump|pp-bizon|nova|xm1014|mag-7|negev|m249|smg|shotgun|heavy/.test(value)) return 'compact'
    if (/desert eagle|usp-?s|glock-18|p250|five-?seven|tec-?9|cz75|p2000|r8|dual berettas|pistol/.test(value)) return 'pistol'
    if (/crate|package|capsule|souvenir|weapon case|container|box/.test(value) || /\bcase\b/.test(value)) return 'crate'
    return 'crest'
}

function paletteFor(alt, rarity) {
    const hint = String(rarity || '').toLowerCase()
    const accent = Object.entries(RARITY_COLORS).find(([name]) => hint.includes(name))?.[1]
    const base = PALETTES[hashText(alt) % PALETTES.length]
    return accent ? [accent, base[1], base[2], base[3]] : base
}

function defs(colors, id) {
    const [accent, mid, dark, light] = colors
    return `<defs>
        <linearGradient id="${id}-metal" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="${light}" stop-opacity=".95"/><stop offset=".28" stop-color="${accent}"/><stop offset=".72" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/>
        </linearGradient>
        <linearGradient id="${id}-edge" x1="0" y1="0" x2="1" y2="0"><stop stop-color="${light}"/><stop offset=".45" stop-color="${accent}"/><stop offset="1" stop-color="${mid}"/></linearGradient>
        <radialGradient id="${id}-glow"><stop stop-color="${light}" stop-opacity=".95"/><stop offset=".36" stop-color="${accent}" stop-opacity=".5"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>
        <filter id="${id}-shadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#000" flood-opacity=".65"/></filter>
    </defs>`
}

function capsuleArtwork(colors, id, variant) {
    const [accent, mid, dark, light] = colors
    const emblem = variant % 2 === 0
        ? `<path d="M160 75l24 39-24 39-24-39z" fill="none" stroke="${light}" stroke-width="4"/>`
        : `<circle cx="160" cy="114" r="23" fill="none" stroke="${light}" stroke-width="4"/><path d="M145 114h30M160 99v30" stroke="${accent}" stroke-width="3"/>`
    return `<g filter="url(#${id}-shadow)">
        <ellipse cx="160" cy="187" rx="66" ry="12" fill="#000" opacity=".45"/>
        <ellipse cx="160" cy="52" rx="62" ry="18" fill="${light}" stroke="${dark}" stroke-width="3"/>
        <path d="M98 52v119c0 12 28 22 62 22s62-10 62-22V52" fill="url(#${id}-metal)" stroke="${light}" stroke-width="3"/>
        <ellipse cx="160" cy="171" rx="62" ry="18" fill="${dark}" stroke="${light}" stroke-width="3"/>
        <path d="M103 78h114M103 151h114" stroke="${accent}" stroke-width="7" opacity=".78"/>
        <path d="M108 66v103M212 66v103" stroke="${mid}" stroke-width="8" opacity=".8"/>
        <rect x="116" y="97" width="88" height="35" rx="8" fill="${dark}" stroke="${accent}" stroke-width="2"/>
        ${emblem}
    </g>`
}

function packageArtwork(colors, id, variant) {
    const [accent, , dark, light] = colors
    const seal = variant % 2 === 0
        ? `<circle cx="160" cy="112" r="19" fill="${dark}" stroke="${light}" stroke-width="3"/><path d="M150 112h20M160 102v20" stroke="${accent}" stroke-width="3"/>`
        : `<path d="M145 99h30v28h-30z" fill="none" stroke="${light}" stroke-width="3"/><path d="M151 105h18v16h-18z" fill="${accent}" opacity=".8"/>`
    return `<g filter="url(#${id}-shadow)">
        <ellipse cx="160" cy="187" rx="102" ry="12" fill="#000" opacity=".45"/>
        <path d="M66 66l94-30 94 30v105l-94 25-94-25z" fill="url(#${id}-metal)" stroke="${light}" stroke-width="3"/>
        <path d="M66 66l94 28 94-28M160 94v102" fill="none" stroke="${dark}" stroke-width="7"/>
        <path d="M84 75l76 24 76-24M84 158l76 20 76-20" fill="none" stroke="${accent}" stroke-width="3" opacity=".82"/>
        <path d="M66 66l18-18 25 10-18 19zM254 66l-18-18-25 10 18 19zM66 171l18 18 25-10-18-19zM254 171l-18 18-25-10 18-19z" fill="${dark}" stroke="${light}" stroke-width="2"/>
        <rect x="109" y="105" width="102" height="18" rx="5" fill="${dark}" stroke="${accent}" stroke-width="2"/>
        <path d="M118 109l10 10 10-10 10 10 10-10 10 10 10-10 10 10 10-10" fill="none" stroke="${accent}" stroke-width="3"/>
        ${seal}
    </g>`
}

function specialCaseArtwork(colors, id, variant) {
    const [accent, mid, dark, light] = colors
    const mark = variant % 2 === 0
        ? `<path d="M160 78l25 20-10 31h-30l-10-31z" fill="none" stroke="${light}" stroke-width="4"/>`
        : `<path d="M139 106h42l-10 26h-22z" fill="none" stroke="${light}" stroke-width="4"/><path d="M148 116h24" stroke="${accent}" stroke-width="3"/>`
    return `<g filter="url(#${id}-shadow)">
        <ellipse cx="160" cy="188" rx="109" ry="12" fill="#000" opacity=".45"/>
        <path d="M42 72l25-24h186l25 24v80l-25 24H67l-25-24z" fill="url(#${id}-metal)" stroke="${light}" stroke-width="3"/>
        <path d="M67 48v128M253 48v128M42 72h236M42 152h236" stroke="${dark}" stroke-width="7" opacity=".8"/>
        <path d="M54 81h212M54 143h212" stroke="${accent}" stroke-width="3" opacity=".9"/>
        <path d="M49 72l18-17h25v23H49zM271 72l-18-17h-25v23h25zM49 152l18 17h25v-23H49zM271 152l-18 17h-25v-23h25z" fill="${dark}" stroke="${light}" stroke-width="2"/>
        <rect x="77" y="96" width="24" height="38" rx="4" fill="${mid}" stroke="${light}" stroke-width="2"/><rect x="219" y="96" width="24" height="38" rx="4" fill="${mid}" stroke="${light}" stroke-width="2"/>
        <circle cx="89" cy="108" r="5" fill="${accent}"/><circle cx="231" cy="108" r="5" fill="${accent}"/>
        ${mark}
        <path d="M109 57h102v13H109zM109 157h102v13H109z" fill="${dark}" stroke="${light}" stroke-width="2"/>
    </g>`
}

function crateArtwork(colors, id, variant, shape = 'weapon') {
    if (shape === 'capsule') return capsuleArtwork(colors, id, variant)
    if (shape === 'package') return packageArtwork(colors, id, variant)
    if (shape === 'special') return specialCaseArtwork(colors, id, variant)
    const [accent, mid, dark, light] = colors
    const emblem = variant % 3 === 0
        ? '<path d="M160 83l12 18 22 3-16 15 4 22-22-10-22 10 4-22-16-15 22-3z" fill="none" stroke="url(#' + id + '-edge)" stroke-width="4"/>'
        : variant % 3 === 1
            ? '<circle cx="160" cy="112" r="21" fill="none" stroke="url(#' + id + '-edge)" stroke-width="4"/><path d="M145 112h30M160 97v30" stroke="' + light + '" stroke-width="3"/>'
            : '<path d="M145 95h30v34h-30zM151 101h18v22h-18z" fill="none" stroke="url(#' + id + '-edge)" stroke-width="4"/>'
    return `<g filter="url(#${id}-shadow)">
        <ellipse cx="160" cy="187" rx="113" ry="13" fill="#000" opacity=".45"/>
        <rect x="38" y="45" width="244" height="126" rx="14" fill="url(#${id}-metal)" stroke="${light}" stroke-opacity=".72" stroke-width="3"/>
        <path d="M52 73h216M52 145h216" stroke="${dark}" stroke-opacity=".8" stroke-width="8"/>
        <path d="M47 67h226M47 151h226" stroke="${accent}" stroke-opacity=".45" stroke-width="2"/>
        <path d="M58 46v125M262 46v125" stroke="${light}" stroke-opacity=".46" stroke-width="3"/>
        <path d="M40 61l18-16h23v20H40zM280 61l-18-16h-23v20h41zM40 155l18 16h23v-20H40zM280 155l-18 16h-23v-20h41z" fill="${dark}" stroke="${light}" stroke-width="2"/>
        <rect x="123" y="53" width="74" height="16" rx="5" fill="${dark}" stroke="${light}" stroke-width="2"/>
        <rect x="126" y="147" width="68" height="12" rx="4" fill="${dark}" stroke="${light}" stroke-width="2"/>
        <rect x="92" y="101" width="136" height="18" rx="4" fill="${dark}" stroke="${accent}" stroke-width="2"/>
        <path d="M101 105l10 10 10-10 10 10 10-10 10 10 10-10 10 10 10-10 10 10 10-10 10 10" fill="none" stroke="${accent}" stroke-width="4" opacity=".9"/>
        <rect x="71" y="88" width="22" height="44" rx="4" fill="${mid}" stroke="${light}" stroke-width="2"/><rect x="227" y="88" width="22" height="44" rx="4" fill="${mid}" stroke="${light}" stroke-width="2"/>
        <circle cx="82" cy="101" r="5" fill="${accent}"/><circle cx="238" cy="101" r="5" fill="${accent}"/>
        ${emblem}
        <path d="M57 58h34M229 58h34M57 157h34M229 157h34" stroke="${light}" stroke-width="4" stroke-linecap="round" opacity=".75"/>
    </g>`
}

function knifeArtwork(colors, id) {
    const [accent, mid, dark, light] = colors
    return `<g filter="url(#${id}-shadow)">
        <ellipse cx="155" cy="184" rx="103" ry="10" fill="#000" opacity=".42"/>
        <circle cx="186" cy="94" r="82" fill="url(#${id}-glow)" opacity=".22"/>
        <path d="M46 157c25-36 53-63 91-82 31-16 63-26 108-28-20 34-41 64-72 83-39 24-83 31-127 27z" fill="url(#${id}-metal)" stroke="${light}" stroke-width="3"/>
        <path d="M54 153c49-7 94-31 145-83-36 51-73 81-131 94" fill="none" stroke="${accent}" stroke-width="6" stroke-linecap="round"/>
        <path d="M242 47l20-7-13 20" fill="${light}" opacity=".8"/>
        <path d="M50 152l-28 23 11-31 19-11z" fill="${dark}" stroke="${mid}" stroke-width="3"/>
        <path d="M49 148l-27 9 20-21" fill="none" stroke="${accent}" stroke-width="4"/>
        <path d="M77 146l-17 24 15 8 23-29" fill="${dark}" stroke="${light}" stroke-width="3"/>
        <path d="M70 161l19 7M65 170l20 5" stroke="${accent}" stroke-width="3" opacity=".85"/>
        <path d="M103 126l11-7 13 10-9 9z" fill="${light}" opacity=".72"/>
    </g>`
}

function rifleArtwork(colors, id, compact = false) {
    const [accent, mid, dark, light] = colors
    const scale = compact ? ' translate(0 10) scale(.92)' : ''
    return `<g transform="${scale.trim() || 'translate(0 0)'}" filter="url(#${id}-shadow)">
        <ellipse cx="154" cy="181" rx="120" ry="11" fill="#000" opacity=".42"/>
        <path d="M28 132l34-20 36 8 30-18 77 4 30 12 44 4-5 18-72 3-26 19-54-3-26 13-43-5z" fill="url(#${id}-metal)" stroke="${light}" stroke-width="3"/>
        <path d="M43 129l54-6 45 8-8 15-54 2-27 11-18-5z" fill="${dark}" stroke="${mid}" stroke-width="2"/>
        <path d="M118 119l68-4 45 8-5 18-66-2-27 8z" fill="${mid}" stroke="${light}" stroke-width="2"/>
        <path d="M184 111l10-27h47l9 29" fill="${dark}" stroke="${light}" stroke-width="3"/>
        <path d="M199 89h34l7 12h-47z" fill="${accent}" opacity=".82"/>
        <path d="M236 124l63 5-4 12-63-2z" fill="${dark}" stroke="${light}" stroke-width="2"/>
        <path d="M150 142l8 40h-18l-9-39z" fill="${dark}" stroke="${light}" stroke-width="2"/>
        <path d="M105 145l-15 25-19-5 13-25z" fill="${dark}" stroke="${light}" stroke-width="2"/>
        <path d="M47 135h52M128 128h76M234 134h36" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
        <circle cx="216" cy="122" r="5" fill="${light}"/><circle cx="226" cy="122" r="5" fill="${accent}"/>
    </g>`
}

function pistolArtwork(colors, id) {
    const [accent, mid, dark, light] = colors
    return `<g filter="url(#${id}-shadow)">
        <ellipse cx="157" cy="181" rx="92" ry="10" fill="#000" opacity=".42"/>
        <path d="M44 89h158l40 21-7 25-74 2-13 54-34-3 5-56-75-10z" fill="url(#${id}-metal)" stroke="${light}" stroke-width="3"/>
        <path d="M46 91h155l20 12H55z" fill="${dark}" stroke="${mid}" stroke-width="2"/>
        <path d="M105 133l34 1-11 51-31-3z" fill="${dark}" stroke="${light}" stroke-width="3"/>
        <path d="M112 139l20 2-8 33-20-3z" fill="${mid}" opacity=".9"/>
        <path d="M204 94l35 16-5 18-35-3z" fill="${dark}" stroke="${accent}" stroke-width="3"/>
        <path d="M70 104h74M79 113h63M155 103h38" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
        <circle cx="185" cy="116" r="8" fill="${dark}" stroke="${light}" stroke-width="2"/><circle cx="185" cy="116" r="3" fill="${accent}"/>
    </g>`
}

function gloveArtwork(colors, id) {
    const [accent, mid, dark, light] = colors
    return `<g filter="url(#${id}-shadow)">
        <ellipse cx="159" cy="185" rx="76" ry="10" fill="#000" opacity=".42"/>
        <path d="M94 170c-14-19-19-39-14-68l8-44c2-10 16-10 17 1l2 34 8-58c1-11 16-11 17 1l2 57 8-51c2-10 16-9 17 2l-1 55 9-39c3-10 17-7 17 4l-4 52 15-21c6-8 18 1 14 10l-20 45c-8 20-26 32-50 34z" fill="url(#${id}-metal)" stroke="${light}" stroke-width="3"/>
        <path d="M87 117l30 18 8 37H99c-16-18-20-35-12-55z" fill="${dark}" stroke="${mid}" stroke-width="2"/>
        <path d="M100 111l20 8M101 127l23 8M121 111l18 8M142 111l18 8M163 114l17 8" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
        <path d="M103 157c19 7 39 8 59 1" fill="none" stroke="${light}" stroke-width="4" opacity=".8"/>
    </g>`
}

function crestArtwork(colors, id) {
    const [accent, , dark, light] = colors
    return `<g filter="url(#${id}-shadow)">
        <ellipse cx="160" cy="181" rx="68" ry="10" fill="#000" opacity=".42"/>
        <circle cx="160" cy="107" r="69" fill="url(#${id}-glow)" opacity=".28"/>
        <path d="M160 34l64 24v48c0 40-26 67-64 81-38-14-64-41-64-81V58z" fill="url(#${id}-metal)" stroke="${light}" stroke-width="3"/>
        <path d="M160 52l45 17v36c0 28-17 49-45 62-28-13-45-34-45-62V69z" fill="${dark}" stroke="${accent}" stroke-width="3"/>
        <path d="M160 72l10 23 25 3-19 17 6 25-22-13-22 13 6-25-19-17 25-3z" fill="none" stroke="url(#${id}-edge)" stroke-width="5"/>
        <path d="M160 88v51M134 113h52" stroke="${light}" stroke-width="3" opacity=".72"/>
    </g>`
}

/** Build a compact, deterministic SVG data URI for unavailable case art. */
export function buildCaseArtSvgDataUri({ alt = '', rarity = '', kind = '' } = {}) {
    const seed = hashText(`${kind}|${alt}`)
    const colors = paletteFor(alt, rarity)
    const id = `case-art-${seed.toString(36)}`
    const type = classifyArtwork(alt, kind)
    const crateHint = `${kind || ''} ${alt || ''}`.toLowerCase()
    const crateShape = /sticker|capsule/.test(crateHint)
        ? 'capsule'
        : /souvenir|package|parcel/.test(crateHint)
            ? 'package'
            : /glove|knife case|special/.test(crateHint)
                ? 'special'
                : 'weapon'
    const artwork = type === 'crate'
        ? crateArtwork(colors, id, seed, crateShape)
        : type === 'knife'
            ? knifeArtwork(colors, id)
            : type === 'rifle'
                ? rifleArtwork(colors, id)
                : type === 'compact'
                    ? rifleArtwork(colors, id, true)
                    : type === 'pistol'
                        ? pistolArtwork(colors, id)
                        : type === 'glove'
                            ? gloveArtwork(colors, id)
                            : crestArtwork(colors, id)
    const label = escapeXml(alt || 'Case artwork')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220" role="img" aria-label="${label} artwork"><rect width="320" height="220" rx="18" fill="#08111f"/><path d="M0 178h320" stroke="#fff" stroke-opacity=".08"/><path d="M18 24h284M18 196h284" stroke="#fff" stroke-opacity=".05"/>${defs(colors, id)}${artwork}</svg>`
    return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export function classifyCaseArt(alt, kind) {
    return classifyArtwork(alt, kind)
}
