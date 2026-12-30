import { resolveTierArt, svgId } from './packArtSvg'

function TierCrest({ tier, cx = 150, cy = 105, scale = 1 }) {
    const art = resolveTierArt(tier)
    const transform = 'translate(' + cx + ' ' + cy + ') scale(' + scale + ')'
    if (tier === 'mythic') {
        return <g transform={transform}>
            <path d="M0-56 14-18 52-36 30 0 56 28 15 20 0 58-15 20-56 28-30 0-52-36-14-18Z" fill={art.accent} fillOpacity=".2" stroke={art.edge} strokeWidth="3" />
            <circle r="24" fill={art.dark} stroke={art.edge} strokeWidth="3" /><circle r="9" fill={art.accent} /><path d="M-38 0h76M0-38v76" stroke={art.accent} strokeWidth="2" opacity=".8" />
        </g>
    }
    if (tier === 'legendary') {
        return <g transform={transform}>
            <path d="M-48 29-38-25-15-8 0-42 15-8 38-25 48 29Z" fill={art.accent} fillOpacity=".28" stroke={art.edge} strokeWidth="3" />
            <path d="M-32 30h64l-8 14h-48z" fill={art.mid} stroke={art.edge} strokeWidth="3" /><circle cx="-22" cy="-2" r="5" fill={art.edge} /><circle cx="0" cy="-18" r="5" fill={art.edge} /><circle cx="22" cy="-2" r="5" fill={art.edge} />
        </g>
    }
    if (tier === 'epic') {
        return <g transform={transform}>
            <path d="M0-56 46-28 46 28 0 56-46 28-46-28Z" fill={art.accent} fillOpacity=".24" stroke={art.edge} strokeWidth="3" />
            <path d="M0-31 28 0 0 31-28 0Z" fill={art.dark} stroke={art.edge} strokeWidth="3" /><path d="M0-17 14 0 0 17-14 0Z" fill={art.accent} />
        </g>
    }
    if (tier === 'rare') {
        return <g transform={transform}>
            <path d="M0-56 50 0 0 56-50 0Z" fill={art.accent} fillOpacity=".22" stroke={art.edge} strokeWidth="3" /><path d="M-34 0h68M0-34v68" stroke={art.edge} strokeWidth="2" opacity=".8" /><circle r="17" fill={art.dark} stroke={art.edge} strokeWidth="3" /><circle r="6" fill={art.accent} />
        </g>
    }
    return <g transform={transform}>
        <path d="M0-54 15-15 54 0 15 15 0 54-15 15-54 0-15-15Z" fill={art.accent} fillOpacity=".23" stroke={art.edge} strokeWidth="3" /><circle r="17" fill={art.dark} stroke={art.edge} strokeWidth="3" /><path d="M-8 0h16M0-8v16" stroke={art.accent} strokeWidth="3" />
    </g>
}

const PACK_IMAGES = {
    common: '/assets/games/packs/pack-common.webp',
    rare: '/assets/games/packs/pack-rare.webp',
    mythic: '/assets/games/packs/pack-mythic.webp',
}

export function BoosterPackArt({ tier = 'common', id = 'sealed-pack', index = 0 }) {
    const art = resolveTierArt(tier)
    return (
        <div className="packs-art packs-art-pack packs-studio-pack" role="img" aria-label={art.label + ' booster pack'} data-pack-id={id} data-pack-index={index}>
            <img src={PACK_IMAGES[tier] || PACK_IMAGES.common} alt={art.label + ' studio foil booster pack'} loading="eager" decoding="async" />
            <span className="packs-pack-label">{art.label}</span>
            <span className="packs-pack-shine" aria-hidden="true" />
        </div>
    )
}

export function PackCardArt({ item, tier = 'common', id = 'revealed-card', index = 0 }) {
    const art = resolveTierArt(tier)
    const prefix = svgId(id + '-' + tier + '-' + index)
    const accent = item?.color || art.accent
    return <svg className="packs-art packs-art-card" viewBox="0 0 180 236" aria-hidden="true" focusable="false">
        <defs>
            <linearGradient id={prefix + '-card'} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff" /><stop offset=".18" stopColor={accent} /><stop offset=".5" stopColor={art.dark} /><stop offset="1" stopColor="#070914" /></linearGradient>
            <linearGradient id={prefix + '-holo'} x1="0" y1="0" x2="1" y2="0"><stop stopColor="#fff" stopOpacity="0" /><stop offset=".43" stopColor="#fff" stopOpacity=".68" /><stop offset=".57" stopColor="#fff" stopOpacity="0" /></linearGradient>
            <filter id={prefix + '-glow'} x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="6" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        <rect x="5" y="5" width="170" height="226" rx="15" fill={'url(#' + prefix + '-card)'} stroke={accent} strokeWidth="3" />
        <rect x="13" y="13" width="154" height="210" rx="11" fill="none" stroke="#fff" strokeOpacity=".32" />
        <path d="M22 57h136M22 184h136" stroke={accent} strokeOpacity=".8" />
        <TierCrest tier={tier} cx="90" cy="119" scale=".78" />
        <circle cx="90" cy="119" r="57" fill="none" stroke={accent} strokeOpacity=".45" strokeDasharray="3 6" />
        <path className="packs-art-holo" d="M-16 234 164 8" stroke={'url(#' + prefix + '-holo)'} strokeWidth="28" opacity=".62" />
        <text x="90" y="35" textAnchor="middle" fill="#fff" fontSize="9" fontWeight="900" letterSpacing="1.2">{art.label} COLLECTION</text>
        <text x="90" y="211" textAnchor="middle" fill="#fff" fontSize="8" fontWeight="800" letterSpacing=".8">FOIL EDITION</text>
    </svg>
}

export default function PackArt(props) {
    return props.revealed ? <PackCardArt {...props} /> : <BoosterPackArt {...props} />
}
