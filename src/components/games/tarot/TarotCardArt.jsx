import { SUITS } from './tarotModel'

const MAJOR = {
    fool: ['spark', 'OPEN ROAD', '#9be7ff', 'wanderer'],
    magician: ['infinity', 'FOCUS', '#ffc46b', 'altar'],
    highpriestess: ['crescent', 'VEIL', '#a7b7ff', 'gate'],
    empress: ['flower', 'ABUNDANCE', '#ff9bc8', 'garden'],
    emperor: ['rook', 'AUTHORITY', '#ff9d6e', 'throne'],
    hierophant: ['cross', 'TRADITION', '#f6d77a', 'pillars'],
    lovers: ['heart', 'CHOICE', '#ff8fb4', 'union'],
    chariot: ['arrow', 'MOTION', '#a4e9ff', 'chariot'],
    strength: ['lion', 'FORTITUDE', '#ffbf69', 'lion'],
    hermit: ['lantern', 'STUDY', '#c7b6ff', 'lantern'],
    wheeloffortune: ['wheel', 'DESTINY', '#ffd76a', 'wheel'],
    justice: ['scales', 'BALANCE', '#b9e7ff', 'scales'],
    hangedman: ['loop', 'SURRENDER', '#e5a8ff', 'hanged'],
    death: ['skull', 'CHANGE', '#ff8b7e', 'phoenix'],
    temperance: ['vessel', 'MEASURE', '#a0e8d5', 'vessels'],
    devil: ['saturn', 'BINDING', '#ff6c8c', 'devil'],
    tower: ['bolt', 'UPHEAVAL', '#ffbd66', 'tower'],
    star: ['star', 'HOPE', '#9cecff', 'star'],
    moon: ['moon', 'DREAM', '#aaa3ff', 'moon'],
    sun: ['sun', 'VITALITY', '#ffe27a', 'sun'],
    judgement: ['note', 'REVIVAL', '#e6b9ff', 'horn'],
    world: ['world', 'WHOLENESS', '#a8f0d0', 'world'],
}
const SUIT_GLYPH = { wands: 'wand', cups: 'cup', swords: 'sword', pentacles: 'pentacle' }

/** Compact suit sigil used by the selector. Kept as an inline SVG so the
 * selector stays sharp at every scale and does not fall back to letter marks. */
export function SuitEmblem({ suit, color, size = 24 }) {
    const stroke = color || SUITS[suit]?.color || '#ffeaa0'
    const common = { fill: 'none', stroke, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }
    let art
    if (suit === 'wands') art = <><path d="M7 21 17 3" {...common} /><path d="M5 21h4M15 3h4" {...common} /><path d="m8 7 3 2M5 13l3 2" {...common} /></>
    if (suit === 'cups') art = <><path d="M4 5h16v5c0 5-3 8-8 8s-8-3-8-8z" {...common} /><path d="M4 8H2c0 5 2 7 6 7M20 8h2c0 5-2 7-6 7M12 18v3M8 23h8" {...common} /></>
    if (suit === 'swords') art = <><path d="m12 2 3 12-3 5-3-5z" fill={stroke} fillOpacity=".18" {...common} /><path d="M4 15h16M12 19v4M9 23h6" {...common} /></>
    if (suit === 'pentacles') art = <><circle cx="12" cy="12" r="9" {...common} /><path d="m12 5 2.1 4.3 4.7.7-3.4 3.3.8 4.7-4.2-2.2-4.2 2.2.8-4.7-3.4-3.3 4.7-.7z" {...common} /></>
    return <svg className="tarot-suit-emblem" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="rgba(3,8,20,.42)" stroke={stroke} strokeOpacity=".28" />{art || <circle cx="12" cy="12" r="5" {...common} />}</svg>
}

function majorKey(name) {
    return String(name || '').toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '')
}
function href(id, name) { return 'url(#' + id + '-' + name + ')' }

function Defs({ id, accent, major }) {
    return (
        <defs>
            <linearGradient id={id + '-sky'} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={major ? '#172452' : '#14213c'} />
                <stop offset="0.56" stopColor={major ? '#382052' : '#1b2b49'} />
                <stop offset="1" stopColor="#080d1c" />
            </linearGradient>
            <linearGradient id={id + '-gold'} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#fff4a8" /><stop offset="0.34" stopColor="#c58d2f" />
                <stop offset="0.62" stopColor="#fff1a0" /><stop offset="1" stopColor="#875118" />
            </linearGradient>
            <radialGradient id={id + '-aura'} cx="50%" cy="42%" r="62%">
                <stop offset="0" stopColor={accent} stopOpacity="0.5" /><stop offset="0.55" stopColor={accent} stopOpacity="0.1" /><stop offset="1" stopColor="#050816" stopOpacity="0" />
            </radialGradient>
            <pattern id={id + '-stars'} width="29" height="29" patternUnits="userSpaceOnUse">
                <circle cx="3" cy="7" r="0.8" fill="#fff4b8" opacity="0.7" /><circle cx="18" cy="20" r="0.6" fill="#9ed7ff" opacity="0.6" />
                <path d="M25 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" fill="#ffe8a1" opacity="0.4" />
            </pattern>
            <filter id={id + '-glow'} x="-80%" y="-80%" width="260%" height="260%">
                <feGaussianBlur stdDeviation="2.2" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
        </defs>
    )
}

function Filigree({ id }) {
    const gold = href(id, 'gold')
    return <g fill="none" stroke={gold} strokeLinecap="round" opacity="0.9">
        <path d="M21 39c10-13 22-18 36-17M21 39c13 1 20 8 20 20M239 39c-10-13-22-18-36-17M239 39c-13 1-20-8-20 20M21 331c10 13 22 18 36 17M239 331c-10 13-22 18-36 17" strokeWidth="1.5" />
        <circle cx="21" cy="39" r="3" fill={gold} stroke="none" /><circle cx="239" cy="39" r="3" fill={gold} stroke="none" />
        <circle cx="21" cy="331" r="3" fill={gold} stroke="none" /><circle cx="239" cy="331" r="3" fill={gold} stroke="none" />
    </g>
}

function TarotGlyph({ name, color }) {
    const stroke = color || '#fff4b8'
    const common = { fill: 'none', stroke, strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }
    let art
    if (name === 'spark' || name === 'star') art = <path d="m10 1 2.1 6.2L18 9l-5.9 2.1L10 18l-2.1-6.9L2 9l5.9-1.8z" fill={stroke} fillOpacity=".24" {...common} />
    else if (name === 'infinity') art = <path d="M2 9c0-3 3.8-4.2 6-1l2 2c2.2 3.2 6 2 6-1s-3.8-4.2-6-1L8 11c-2.2 3.2-6 2-6-1Z" {...common} />
    else if (name === 'crescent' || name === 'moon') art = <path d="M15 2a8 8 0 1 0 1 14A7 7 0 0 1 15 2Z" fill={stroke} fillOpacity=".24" {...common} />
    else if (name === 'flower') art = <><circle cx="10" cy="9" r="2.2" fill={stroke} /><circle cx="10" cy="4" r="2.4" {...common} /><circle cx="15" cy="9" r="2.4" {...common} /><circle cx="10" cy="14" r="2.4" {...common} /><circle cx="5" cy="9" r="2.4" {...common} /></>
    else if (name === 'rook') art = <path d="M4 3v3h2v3h8V6h2V3M6 9l-1 7h10l-1-7M4 19h12" {...common} />
    else if (name === 'cross') art = <path d="M10 2v16M2 10h16M5 4h10M5 16h10" {...common} />
    else if (name === 'heart') art = <path d="M10 17S2 12 2 7a3.5 3.5 0 0 1 6-2.5L10 6l2-1.5A3.5 3.5 0 0 1 18 7c0 5-8 10-8 10Z" fill={stroke} fillOpacity=".24" {...common} />
    else if (name === 'arrow') art = <path d="M3 15 15 3M7 3h8v8" {...common} />
    else if (name === 'lion') art = <><circle cx="10" cy="10" r="4" {...common} /><path d="M5 7 2 4M15 7l3-3M6 14l-3 3M14 14l3 3" {...common} /></>
    else if (name === 'lantern') art = <><path d="M4 17h12M6 17l1-8h6l1 8M7 6h6M10 3v3" {...common} /><circle cx="10" cy="12" r="2" fill={stroke} /></>
    else if (name === 'wheel') art = <><circle cx="10" cy="10" r="7" {...common} /><circle cx="10" cy="10" r="2" fill={stroke} /><path d="M10 3v14M3 10h14M5 5l10 10M15 5 5 15" {...common} /></>
    else if (name === 'scales') art = <><path d="M10 2v15M4 19h12M2 5h16M4 5l-2 6h4zM16 5l-2 6h4z" {...common} /></>
    else if (name === 'loop') art = <><circle cx="10" cy="10" r="5" {...common} /><path d="M10 2v3M10 15v3" {...common} /></>
    else if (name === 'skull') art = <><path d="M5 9a5 5 0 0 1 10 0v4H5zM7 16h6M8 11h.1M12 11h.1" {...common} /><path d="M8 14v2M12 14v2" {...common} /></>
    else if (name === 'vessel') art = <path d="M4 4h12M5 4v4c0 4 2 5 5 5s5-1 5-5V4M10 13v4M6 19h8" {...common} />
    else if (name === 'saturn') art = <><circle cx="10" cy="10" r="4" {...common} /><path d="M2 10h16M13 5l4-2" {...common} /></>
    else if (name === 'bolt') art = <path d="m12 1-7 10h5l-2 7 7-10h-5z" fill={stroke} fillOpacity=".28" {...common} />
    else if (name === 'sun') art = <><circle cx="10" cy="10" r="4" fill={stroke} fillOpacity=".24" {...common} /><path d="M10 1v3M10 16v3M1 10h3M16 10h3M4 4l2 2M14 14l2 2M16 4l-2 2M6 14l-2 2" {...common} /></>
    else if (name === 'note') art = <><path d="M13 3v10M13 3l4-1M13 13c0 2-5 3-5 0s5-3 5 0Z" {...common} /></>
    else if (name === 'world') art = <><circle cx="10" cy="10" r="7" {...common} /><path d="M3 10h14M10 3c3 3 3 11 0 14M10 3c-3 3-3 11 0 14" {...common} /></>
    else if (name === 'wand') art = <path d="M5 17 15 3M4 17h3M14 3h3" {...common} />
    else if (name === 'cup') art = <><path d="M4 4h12v4c0 3-2 5-6 5S4 11 4 8zM10 13v4M6 19h8" {...common} /></>
    else if (name === 'sword') art = <><path d="m10 2 2 8-2 5-2-5zM4 13h12M10 15v4" {...common} /></>
    else if (name === 'pentacle') art = <><circle cx="10" cy="10" r="7" {...common} /><path d="m10 4 1.8 4.1 4.2.4-3.2 2.8.9 4.2-3.7-2.2-3.7 2.2.9-4.2L4 8.5l4.2-.4z" {...common} /></>
    else art = <circle cx="10" cy="10" r="6" {...common} />
    return <g transform="translate(220 15) scale(.85)" aria-hidden="true">{art}</g>
}

function Frame({ id, accent, major, children, label }) {
    return <svg className="tarot-art-svg" viewBox="0 0 260 370" role="img" aria-label={label} preserveAspectRatio="xMidYMid slice">
        <Defs id={id} accent={accent} major={major} />
        <rect width="260" height="370" rx="15" fill={href(id, 'sky')} />
        <rect x="8" y="8" width="244" height="354" rx="12" fill="none" stroke={href(id, 'gold')} strokeWidth="2.4" />
        <rect x="14" y="14" width="232" height="342" rx="10" fill="none" stroke="#d5a747" strokeOpacity="0.5" />
        <Filigree id={id} /><rect x="17" y="47" width="226" height="269" rx="8" fill={href(id, 'aura')} /><rect x="18" y="48" width="224" height="267" rx="8" fill={href(id, 'stars')} opacity="0.28" />
        {children}
    </svg>
}

const sceneStyle = (accent) => ({ fill: 'none', stroke: accent, strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' })
function Scene({ id, motif, accent, title }) {
    const s = sceneStyle(accent)
    const gold = href(id, 'gold')
    let art
    if (motif === 'wanderer') art = <><path d="M62 274c30-39 53-74 95-154" {...s} /><circle cx="162" cy="101" r="16" {...s} /><path d="M172 103c21-9 28 5 27 17-12-5-22-3-28 5M116 190l-18 35 20 11 18-32M69 274l-12 22M69 274l18 20" {...s} /></>
    if (motif === 'altar') art = <><path d="M72 269h116l-10-59H82z" {...s} /><path d="M94 210v-65M130 210v-82M166 210v-65" {...s} /><circle cx="130" cy="112" r="17" {...s} /><path d="M104 123l26 25 26-25M112 88h36M130 72v32" {...s} /></>
    if (motif === 'gate') art = <><path d="M78 274V154c0-35 23-56 52-56s52 21 52 56v120M91 274V162c0-25 14-41 39-41s39 16 39 41v112" {...s} /><circle cx="88" cy="85" r="22" fill="#9eaefc" fillOpacity=".55" /><circle cx="174" cy="85" r="22" fill="#ffd778" fillOpacity=".55" /><path d="M96 67c-16 17-8 31 8 39-20 6-36-7-37-21 0-14 13-27 29-18M167 67c16 17 8 31-8 39 20 6 36-7 37-21 0-14-13-27-29-18" fill="#252b67" /></>
    if (motif === 'garden') art = <><path d="M72 274c12-30 22-48 58-48s46 18 58 48M130 226c-11-44-6-71 0-92 8 23 13 49 0 92" {...s} /><path d="M130 196c-30-25-48-22-60-9 23 20 41 19 60 9M130 192c30-25 48-22 60-9-23 20-41 19-60 9" {...s} /><circle cx="130" cy="103" r="12" fill={accent} /></>
    if (motif === 'throne') art = <><path d="M75 273h110l-12-66H87zM88 207l-14-79 29 26 27-46 27 46 29-26-14 79" {...s} /><path d="M110 167h40v40h-40z" fill={accent} fillOpacity=".3" stroke={accent} strokeWidth="2" /><circle cx="130" cy="102" r="10" fill={accent} /></>
    if (motif === 'pillars') art = <><path d="M72 274h116M82 274V121h28v153M150 274V121h28v153M75 121h42M147 121h42" {...s} /><path d="M102 155h56v80h-56zM130 155v80M102 195h56" {...s} /></>
    if (motif === 'union') art = <><path d="M130 272c-9-45-37-70-65-96 24-9 49 12 65 37 16-25 41-46 65-37-28 26-56 51-65 96" {...s} /><circle cx="103" cy="131" r="19" {...s} /><circle cx="157" cy="131" r="19" {...s} /><path d="M103 150c4 35 18 49 27 60 9-11 23-25 27-60M130 80v32M116 96h28" {...s} /></>
    if (motif === 'chariot') art = <><path d="M81 270l-13-73h124l-13 73zM98 197v-61h64M88 136h84" {...s} /><circle cx="102" cy="278" r="15" {...s} /><circle cx="158" cy="278" r="15" {...s} /><path d="M120 136v-32M140 136v-32M109 103h42M105 197c-21-17-30-21-39-8M155 197c21-17 30-21 39-8" {...s} /></>
    if (motif === 'lion') art = <><circle cx="130" cy="171" r="40" {...s} /><path d="M96 154c-24-17-29-34-18-49 14 18 30 20 42 7M164 154c24-17 29-34 18-49-14 18-30 20-42 7M120 190c7 7 13 7 20 0M130 211v56M130 267l-22 17M130 267l22 17" {...s} /><circle cx="115" cy="168" r="4" fill={accent} /><circle cx="145" cy="168" r="4" fill={accent} /></>
    if (motif === 'lantern') art = <><path d="M130 106v168M130 106l-26 17M130 106l26 17M79 274c9-37 27-51 51-51s42 14 51 51M91 278h78" {...s} /><circle cx="130" cy="104" r="28" fill={accent} fillOpacity=".16" stroke={accent} strokeWidth="2" /><circle cx="130" cy="104" r="12" fill={accent} fillOpacity=".7" /></>
    if (motif === 'wheel') art = <><circle cx="130" cy="176" r="76" {...s} /><circle cx="130" cy="176" r="17" fill={accent} fillOpacity=".35" stroke={accent} strokeWidth="2" /><path d="M130 100v152M54 176h152M76 122l108 108M184 122L76 230" {...s} /><path d="M82 270c24-28 72-28 96 0M73 94c24 22 90 22 114 0" {...s} /></>
    if (motif === 'scales') art = <><path d="M130 108v167M92 275h76M73 125h114M80 125l-25 61h50zM180 125l-25 61h50z" {...s} /><circle cx="130" cy="105" r="13" {...s} /><path d="M112 100l18-36 18 36" {...s} /></>
    if (motif === 'hanged') art = <><path d="M76 105h108M90 105v-22M170 105v-22M130 105v54M130 159l-28 43 28 17 28-17z" {...s} /><circle cx="130" cy="220" r="17" {...s} /><path d="M116 237l-24 38M144 237l24 38M113 191h34" {...s} /></>
    if (motif === 'phoenix') art = <><path d="M130 274c-42-25-55-61-31-83 5 29 17 37 31 44 14-7 26-15 31-44 24 22 11 58-31 83M130 235c-22-42-18-67 0-94 18 27 22 52 0 94" {...s} /><path d="M102 222c-28-12-45-4-54 15 21 8 39 4 54-15M158 222c28-12 45-4 54 15-21 8-39 4-54-15" {...s} /></>
    if (motif === 'vessels') art = <><path d="M78 131h43v21c0 26-10 36-22 47-12-11-21-21-21-47zM139 131h43v21c0 26-10 36-22 47-12-11-21-21-21-47zM121 143c19 9 19 25 0 35M139 178c-19 9-19 25 0 35M78 274c28-18 76-18 104 0" {...s} /></>
    if (motif === 'devil') art = <><circle cx="130" cy="176" r="39" {...s} /><path d="M100 157c-28-47-47-39-42-16 7 30 27 35 42 30M160 157c28-47 47-39 42-16-7 30-27 35-42 30M112 188h36M120 206h20M130 215v50M93 266h74" {...s} /><circle cx="116" cy="170" r="4" fill={accent} /><circle cx="144" cy="170" r="4" fill={accent} /></>
    if (motif === 'tower') art = <><path d="M92 274l8-152h60l8 152zM91 122h78l-12-23h-54zM103 157h54M100 202h60M121 122v145M139 122v145" {...s} /><path d="M130 82l13 20-19 18 9 22-18 22" stroke="#ffdd86" strokeWidth="4" fill="none" /></>
    if (motif === 'star') art = <><path d="M130 93l12 29 31 2-24 19 8 31-27-17-27 17 8-31-24-19 31-2z" fill={accent} fillOpacity=".58" stroke={accent} strokeWidth="2" /><path d="M83 270c-9-36 4-75 31-87 11 21 13 42 1 87M177 270c9-36-4-75-31-87-11 21-13 42-1 87" {...s} /><circle cx="74" cy="98" r="5" fill={accent} /><circle cx="192" cy="95" r="4" fill={accent} /></>
    if (motif === 'moon') art = <><circle cx="130" cy="142" r="43" fill={accent} fillOpacity=".55" /><path d="M145 102c-30 19-30 58 0 81-21 1-42-14-42-41s21-42 42-40z" fill="#252a68" /><path d="M72 276c17-45 41-58 58-58s41 13 58 58M76 176c-19-8-26-27-14-44 13 9 19 25 14 44M184 176c19-8 26-27 14-44-13 9-19 25-14 44" {...s} /></>
    if (motif === 'sun') art = <><circle cx="130" cy="154" r="46" fill={accent} fillOpacity=".7" stroke={gold} strokeWidth="2" /><path d="M130 78v18M130 212v18M54 154h18M188 154h18M76 100l13 13M171 195l13 13M184 100l-13 13M89 195l-13 13" stroke={accent} strokeWidth="4" /><path d="M93 274c13-37 61-37 74 0" {...s} /><path d="M111 154h38M130 135v38" stroke="#5b3a17" strokeWidth="3" /></>
    if (motif === 'horn') art = <><path d="M82 97c37 24 59 24 96 0l-11 39c-28 17-46 17-74 0zM95 117l-22 47M165 117l22 47M78 164c-31 13-31 40 2 46M182 164c31 13 31 40-2 46" {...s} /><circle cx="130" cy="178" r="19" fill={accent} fillOpacity=".54" stroke={accent} strokeWidth="2" /><path d="M130 197v62M104 275h52" {...s} /></>
    if (motif === 'world') art = <><ellipse cx="130" cy="178" rx="61" ry="82" {...s} /><ellipse cx="130" cy="178" rx="42" ry="82" {...s} /><ellipse cx="130" cy="178" rx="61" ry="30" {...s} /><circle cx="130" cy="178" r="20" fill={accent} fillOpacity=".54" stroke={accent} strokeWidth="2" /><path d="M78 103l-11-21M182 103l11-21M78 253l-11 21M182 253l11 21" {...s} /></>
    return <g filter={href(id, 'glow')}>{art}<circle cx="130" cy="178" r="76" fill="none" stroke={gold} strokeOpacity=".42" strokeDasharray="2 7" /><text x="130" y="299" textAnchor="middle" fill={accent} fontSize="10" fontWeight="900" letterSpacing="2">{title}</text></g>
}

function Pips({ suit, color }) {
    const count = Math.min(10, Number(String(suit.rank)) || 3)
    const points = Array.from({ length: count }, (_, i) => {
        const row = Math.floor(i / 2)
        const rows = Math.ceil(count / 2)
        return { x: i % 2 ? 163 : 97, y: 108 + row * (120 / Math.max(rows - 1, 1)), flip: i % 2 }
    })
    return <g>{points.map((p, i) => <g key={i} transform={'translate(' + p.x + ' ' + p.y + ') rotate(' + (p.flip ? 180 : 0) + ')'}>
        {suit.suit === 'wands' && <path d="M0-25L7-8 4 25H-4L-7-8z" fill={color} stroke="#fff" strokeOpacity=".45" />}
        {suit.suit === 'cups' && <path d="M-16-12c0 24 6 32 16 32s16-8 16-32H-16zM0 20v12M-10 32h20" fill={color} fillOpacity=".75" stroke="#fff" strokeOpacity=".5" />}
        {suit.suit === 'swords' && <><path d="M0-28L6 13 0 28-6 13z" fill={color} /><path d="M-16 8H16M0 3v10" stroke="#fff" strokeWidth="3" /></>}
        {suit.suit === 'pentacles' && <><circle r="18" fill={color} fillOpacity=".85" /><circle r="11" fill="none" stroke="#31233e" strokeWidth="2" /><path d="M0-8 3-2 9 0 3 3 0 9-3 3-9 0-3-2z" fill="#31233e" /></>}
    </g>)}</g>
}

function Back({ id }) {
    return <svg className="tarot-art-svg tarot-art-back" viewBox="0 0 260 370" role="img" aria-label="Gilded tarot card back">
        <Defs id={id} accent="#d9a73f" major />
        <rect width="260" height="370" rx="15" fill="#120d29" /><rect x="9" y="9" width="242" height="352" rx="12" fill="none" stroke={href(id, 'gold')} strokeWidth="3" /><rect x="18" y="18" width="224" height="334" rx="9" fill="none" stroke="#d9a73f" strokeOpacity=".55" />
        <path d="M130 40l27 62 63 28-63 28-27 63-27-63-63-28 63-28z" fill="none" stroke="#ffe58b" strokeOpacity=".72" strokeWidth="1.6" /><circle cx="130" cy="185" r="47" fill="#3a2460" stroke={href(id, 'gold')} strokeWidth="2" /><circle cx="130" cy="185" r="33" fill="none" stroke="#ffe58b" strokeOpacity=".7" strokeDasharray="2 6" /><path d="M130 151l9 24 25 2-19 15 6 25-21-14-21 14 6-25-19-15 25-2z" fill="#ffe58b" fillOpacity=".85" /><path d="M39 185h40M181 185h40M130 71v40M130 259v40" stroke="#ffe58b" strokeOpacity=".64" />
    </svg>
}

export default function TarotCardArt({ card, hidden, position, matched, synergy, multiplier }) {
    const safe = String(card?.id || 'back') + '-' + String(position || 'card')
    const id = 'tarot-' + safe.toLowerCase().replace(/[^a-z0-9-]/g, '-')
    if (hidden || !card) return <div className="tarot-card-art tarot-card"><Back id={id} /><span className="tarot-card-position">{position}</span><span className="tarot-hidden-label">Pull</span></div>
    const suit = SUITS[card.suit] || SUITS.major
    const major = Boolean(card.isMajor)
    const info = MAJOR[majorKey(card.name)] || MAJOR.world
    const accent = major ? info[2] : suit.color
    return <div className={'tarot-card-art tarot-card ' + (matched ? 'matched ' : '') + (synergy ? 'synergy ' : '') + (major ? 'major' : '')} style={{ '--rarity': accent }}>
        <Frame id={id} accent={accent} major={major} label={position + ': ' + card.name}>
            {major ? <Scene id={id} motif={info[3]} accent={accent} title={info[1]} /> : <g className="tarot-minor-scene"><circle cx="130" cy="178" r="70" fill="none" stroke={accent} strokeOpacity=".25" strokeDasharray="3 5" /><Pips suit={card} color={accent} /><text x="130" y="299" textAnchor="middle" fill={accent} fontSize="10" fontWeight="900" letterSpacing="2">{suit.name.toUpperCase()}</text></g>}
            <text x="130" y="33" textAnchor="middle" fill="#fff" fontSize="9" fontWeight="900" letterSpacing="1.5">{String(position).toUpperCase()}</text><text x="30" y="34" fill="#ffeaa0" fontSize="11" fontWeight="900">{card.displayRank || card.rank}</text><TarotGlyph name={major ? info[0] : SUIT_GLYPH[card.suit]} color={accent} /><text x="130" y="348" textAnchor="middle" fill="#fff" fontSize="10" fontWeight="900" letterSpacing=".7">{card.name.toUpperCase()}</text><text x="130" y="362" textAnchor="middle" fill={accent} fontSize="11" fontWeight="900">x{Number(multiplier || 0).toFixed(2)}</text>
        </Frame>
    </div>
}
