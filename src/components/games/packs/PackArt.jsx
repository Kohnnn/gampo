import { foilPatternSpec, resolveTierArt, svgId } from './packArtSvg'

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

export function BoosterPackArt({ tier = 'common', id = 'sealed-pack', index = 0 }) {
    const art = resolveTierArt(tier)
    const foil = foilPatternSpec(tier)
    const prefix = svgId(id + '-' + tier + '-' + index)
    return <svg className="packs-art packs-art-pack" viewBox="0 0 300 210" role="img" aria-label={art.label + ' booster pack'} focusable="false">
        <defs>
            <linearGradient id={prefix + '-foil'} x1="0" y1="0" x2="1" y2="1"><stop stopColor={art.edge} /><stop offset=".18" stopColor={art.accent} /><stop offset=".48" stopColor={art.mid} /><stop offset=".76" stopColor={art.dark} /><stop offset="1" stopColor={art.accent} /></linearGradient>
            <linearGradient id={prefix + '-shine'} x1="0" y1="0" x2="1" y2="0"><stop stopColor="#fff" stopOpacity="0" /><stop offset=".45" stopColor="#fff" stopOpacity=".62" /><stop offset=".55" stopColor="#fff" stopOpacity="0" /></linearGradient>
            <pattern id={prefix + '-microfoil'} width={foil.size} height={foil.size} patternUnits="userSpaceOnUse" patternTransform="rotate(24)"><path d={`M0 ${foil.size / 2}h${foil.size}M${foil.size / 2} 0v${foil.size}`} stroke={foil.edge} strokeOpacity={foil.opacity} strokeWidth="1" /><circle cx={foil.size / 2} cy={foil.size / 2} r="2" fill={foil.accent} fillOpacity={foil.opacity + .06} /></pattern>
            <filter id={prefix + '-shadow'} x="-20%" y="-30%" width="140%" height="170%"><feDropShadow dx="0" dy="12" stdDeviation="8" floodColor="#000" floodOpacity=".65" /></filter>
        </defs>
        <ellipse cx="150" cy="191" rx="104" ry="12" fill="#000" opacity=".45" />
        <g filter={'url(#' + prefix + '-shadow)'}>
            <path d="M48 28 62 17 76 28 90 17 104 28 118 17 132 28 146 17 160 28 174 17 188 28 202 17 216 28 230 17 244 28 252 48 240 184 150 198 60 184Z" fill={'url(#' + prefix + '-foil)'} stroke={art.edge} strokeWidth="3" />
            <path d="m48 28 10 12-8 13 9 13-8 13 9 13-8 13 9 13-8 13 9 13-8 13 8 13M252 48l-10 12 8 13-9 13 8 13-9 13 8 13-9 13 8 13-9 13 8 13-9 13" fill="none" stroke={art.edge} strokeWidth="3" opacity=".9" />
            <path d="M61 58 150 47 239 58 229 169 150 184 71 169Z" fill={art.dark} fillOpacity=".72" stroke={art.accent} strokeWidth="2" />
            <path d="M61 58 150 47 239 58 229 169 150 184 71 169Z" fill={'url(#' + prefix + '-microfoil)'} opacity=".85" />
            <path d="M78 74 222 74M76 157 224 157" stroke={art.accent} strokeWidth="2" opacity=".75" />
            <TierCrest tier={tier} cx="150" cy="114" scale=".66" />
            <text x="150" y="67" textAnchor="middle" fill={art.edge} fontSize="11" fontWeight="900" letterSpacing="2">{art.label} RESERVE</text>
            <text x="150" y="173" textAnchor="middle" fill={art.edge} fontSize="8" fontWeight="800" letterSpacing="1.4">TEAR THE SEAL</text>
            <path d="M64 33 236 33" stroke={'url(#' + prefix + '-shine)'} strokeWidth="10" opacity=".9" />
            <path className="packs-tear-line" d="M57 48 75 53 92 47 111 53 130 47 150 53 171 47 190 53 209 47 243 53" fill="none" stroke={art.edge} strokeWidth="2.4" strokeDasharray="5 4" />
            <g className="packs-seal-burst" fill="none" stroke={art.edge} strokeWidth="1.6" opacity=".7">
                <path d="m150 42-5-12m5 12 5-12m-5 12-12-7m12 7 12-7" />
            </g>
        </g>
    </svg>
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
