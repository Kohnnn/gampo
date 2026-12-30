const symbolNames = {
    sun: 'Sun sigil',
    moon: 'Moon sigil',
    star: 'Star sigil',
    skull: 'Skull sigil',
    mystery: 'Sealed rune',
}

const palettes = {
    sun: { glow: '#ffd76b', ink: '#8a4f19', halo: '#fff1a8' },
    moon: { glow: '#8dd8ff', ink: '#264b78', halo: '#c7f0ff' },
    star: { glow: '#d7a7ff', ink: '#56318d', halo: '#f1dcff' },
    skull: { glow: '#ff8c8c', ink: '#7d202b', halo: '#ffd0c7' },
    mystery: { glow: '#e8c879', ink: '#654c25', halo: '#fff0b0' },
}

function RuneDots({ color, count = 8, radius = 40 }) {
    return Array.from({ length: count }, (_, index) => {
        const angle = (Math.PI * 2 * index) / count - Math.PI / 2
        const x = 70 + Math.cos(angle) * radius
        const y = 70 + Math.sin(angle) * radius
        return <circle key={index} cx={x.toFixed(2)} cy={y.toFixed(2)} r="1.8" fill={color} opacity=".8" />
    })
}

export function TomeSymbolArt({ symbol = 'mystery', index = 0 }) {
    const safeSymbol = palettes[symbol] ? symbol : 'mystery'
    const palette = palettes[safeSymbol]
    const uid = 'tome-rune-' + safeSymbol + '-' + index
    return (
        <svg
            className={'tome-symbol-art tome-symbol-art-' + safeSymbol}
            viewBox="0 0 140 140"
            role="img"
            aria-label={symbolNames[safeSymbol]}
            focusable="false"
        >
            <defs>
                <radialGradient id={uid + '-halo'} cx="50%" cy="46%" r="58%">
                    <stop offset="0" stopColor={palette.halo} stopOpacity=".95" />
                    <stop offset=".48" stopColor={palette.glow} stopOpacity=".4" />
                    <stop offset="1" stopColor={palette.glow} stopOpacity="0" />
                </radialGradient>
                <linearGradient id={uid + '-metal'} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#fff4ad" />
                    <stop offset=".42" stopColor={palette.glow} />
                    <stop offset="1" stopColor={palette.ink} />
                </linearGradient>
                <filter id={uid + '-glow'} x="-60%" y="-60%" width="220%" height="220%">
                    <feGaussianBlur stdDeviation="3.5" result="blur" />
                    <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
            </defs>
            <circle className="tome-symbol-art-halo" cx="70" cy="70" r="62" fill={'url(#' + uid + '-halo)'} />
            <circle className="tome-symbol-art-orbit" cx="70" cy="70" r="49" fill="none" stroke={palette.glow} strokeOpacity=".42" strokeWidth="1" strokeDasharray="2 6" />
            <g className="tome-symbol-art-glyph" fill="none" stroke={'url(#' + uid + '-metal)'} strokeLinecap="round" strokeLinejoin="round" filter={'url(#' + uid + '-glow)'}>
                {safeSymbol === 'sun' && <>
                    <circle cx="70" cy="70" r="20" fill={palette.glow} fillOpacity=".25" strokeWidth="3" />
                    <circle cx="70" cy="70" r="11" fill={palette.glow} fillOpacity=".32" strokeWidth="2" />
                    {Array.from({ length: 12 }, (_, ray) => {
                        const angle = (Math.PI * 2 * ray) / 12
                        const x1 = 70 + Math.cos(angle) * 28
                        const y1 = 70 + Math.sin(angle) * 28
                        const x2 = 70 + Math.cos(angle) * 40
                        const y2 = 70 + Math.sin(angle) * 40
                        return <path key={ray} d={'M' + x1.toFixed(2) + ' ' + y1.toFixed(2) + 'L' + x2.toFixed(2) + ' ' + y2.toFixed(2)} strokeWidth="3" />
                    })}
                </>}
                {safeSymbol === 'moon' && <>
                    <path d="M84 34c-18 5-29 20-29 37 0 21 17 36 37 36 9 0 18-3 25-9-7 2-14 1-20-2-17-7-25-28-18-45 2-7 5-12 10-17-2 0-3 0-5 0Z" fill={palette.glow} fillOpacity=".35" strokeWidth="3" />
                    <path d="M37 47l3 6 6 3-6 3-3 6-3-6-6-3 6-3 3-6Z" fill={palette.halo} strokeWidth="1.5" />
                </>}
                {safeSymbol === 'star' && <>
                    <path d="m70 25 10.5 29 30.8 1.1-24.1 18.6 8.3 29.7L70 86l-25.5 17.4 8.3-29.7-24.1-18.6L59.5 54 70 25Z" fill={palette.glow} fillOpacity=".36" strokeWidth="3" />
                    <circle cx="70" cy="70" r="7" fill={palette.halo} fillOpacity=".8" strokeWidth="2" />
                </>}
                {safeSymbol === 'skull' && <>
                    <path d="M42 65c0-18 12-31 28-31s28 13 28 31c0 12-6 21-15 25v12H57V90c-9-4-15-13-15-25Z" fill={palette.glow} fillOpacity=".3" strokeWidth="3" />
                    <circle cx="58" cy="65" r="7" fill="#241520" strokeWidth="2" />
                    <circle cx="82" cy="65" r="7" fill="#241520" strokeWidth="2" />
                    <path d="M64 84l6-8 6 8-6 6-6-6ZM56 103h28M62 99v8M70 99v8M78 99v8" strokeWidth="3" />
                </>}
                {safeSymbol === 'mystery' && <>
                    <path d="M70 28 105 48v44l-35 20-35-20V48l35-20Z" fill={palette.glow} fillOpacity=".2" strokeWidth="3" />
                    <path d="m70 46 5 12 13 1-10 8 3 13-11-7-11 7 3-13-10-8 13-1 5-12Z" fill={palette.halo} fillOpacity=".52" strokeWidth="2" />
                    <path d="M70 28v18M35 48l10 7M105 48l-10 7M35 92l12-7M105 92l-12-7M70 112V94" strokeWidth="1.5" opacity=".8" />
                </>}
            </g>
            <RuneDots color={palette.glow} />
        </svg>
    )
}

export function TomeCabinetArt() {
    return (
        <svg className="tome-cabinet-art" viewBox="0 0 360 142" role="img" aria-label="Illuminated Tome of Life grimoire" focusable="false">
            <defs>
                <linearGradient id="tome-cabinet-cover" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#7d5525" />
                    <stop offset=".35" stopColor="#3a2115" />
                    <stop offset=".68" stopColor="#170e0b" />
                    <stop offset="1" stopColor="#8b6129" />
                </linearGradient>
                <linearGradient id="tome-cabinet-page" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#fff0b4" />
                    <stop offset=".18" stopColor="#d7ae56" />
                    <stop offset="1" stopColor="#65451f" />
                </linearGradient>
                <radialGradient id="tome-cabinet-lamp" cx="50%" cy="46%" r="52%">
                    <stop offset="0" stopColor="#fff6b7" stopOpacity=".9" />
                    <stop offset=".34" stopColor="#f4bd56" stopOpacity=".45" />
                    <stop offset="1" stopColor="#e88c33" stopOpacity="0" />
                </radialGradient>
                <filter id="tome-cabinet-soft-glow" x="-50%" y="-100%" width="200%" height="300%">
                    <feGaussianBlur stdDeviation="6" result="blur" />
                    <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
                <pattern id="tome-cabinet-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(25)">
                    <path d="M0 0v9" stroke="#d5a64d" strokeOpacity=".13" strokeWidth="2" />
                </pattern>
            </defs>
            <ellipse cx="180" cy="76" rx="148" ry="63" fill="url(#tome-cabinet-lamp)" filter="url(#tome-cabinet-soft-glow)" />
            <path className="tome-cabinet-frame" d="M55 25Q180 4 305 25l-8 95q-117 15-234 0Z" fill="#120b09" fillOpacity=".82" stroke="#d8a84f" strokeOpacity=".55" />
            <path d="M48 22Q180-2 312 22M48 122Q180 142 312 122" fill="none" stroke="#f8d77f" strokeOpacity=".72" strokeWidth="2" strokeDasharray="2 7" />
            <path d="m71 27 8 9-8 9-8-9ZM289 27l-8 9 8 9 8-9Z" fill="#ffe79b" fillOpacity=".75" stroke="#a66e2b" strokeWidth="1" />
            <path d="M62 31Q121 20 174 29v88q-57-13-108-2Z" fill="url(#tome-cabinet-cover)" stroke="#f0c86b" strokeWidth="2" />
            <path d="M186 29q53-9 112 2l-4 85q-51-11-108 2Z" fill="url(#tome-cabinet-cover)" stroke="#f0c86b" strokeWidth="2" />
            <path d="M70 38Q121 29 168 36v72q-46-10-94-3ZM192 36q47-7 98 2l-3 69q-48-8-95 3Z" fill="url(#tome-cabinet-page)" stroke="#f7dc8e" strokeOpacity=".8" />
            <path d="M70 38Q121 29 168 36v72q-46-10-94-3ZM192 36q47-7 98 2l-3 69q-48-8-95 3Z" fill="url(#tome-cabinet-hatch)" />
            <path d="M180 29v91" stroke="#e5b75a" strokeWidth="4" />
            <path d="M82 50q38-12 73-4M82 61q40-11 73-4M82 72q39-10 73-3M202 46q39-7 74 5M202 58q38-7 73 5M202 70q38-7 72 5" fill="none" stroke="#956b2e" strokeOpacity=".56" strokeWidth="2" />
            <path d="M104 95q17-22 29-4 11-20 23 1" fill="none" stroke="#3a7b54" strokeWidth="2" />
            <path d="M106 91q-8-9-12-1M116 84q-2-12 8-13M131 92q8-11 15-7" fill="none" stroke="#8bc16d" strokeWidth="2" />
            <circle cx="241" cy="79" r="15" fill="none" stroke="#8bb7cc" strokeWidth="2" />
            <path d="M241 57v44M219 79h44M226 64l30 30M256 64l-30 30" stroke="#8bb7cc" strokeOpacity=".66" strokeWidth="1.5" />
            <path d="m180 67 4 9 10 1-8 6 2 10-8-5-8 5 2-10-8-6 10-1 4-9Z" fill="#ffe69b" stroke="#a8732d" strokeWidth="1.5" />
            <path d="M57 28l-12 10 10 13 13-8ZM303 28l12 10-10 13-13-8ZM56 113l-11 8 10 12 13-10ZM304 113l11 8-10 12-13-10Z" fill="#d5a34d" stroke="#fff0a4" strokeWidth="1.5" />
            <path d="M43 122h274" stroke="#f4ca6b" strokeOpacity=".7" strokeWidth="3" />
        </svg>
    )
}
