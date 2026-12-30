// Ceremonial mark and studio-backed playing-card face for the Casino War duel table.
import CardFace from '../../ui/CardFace'
export function WarCardFace({ rank, suit, dealing = false, size = 'md', className = '' }) {
    return <CardFace rank={rank} suit={suit} dealing={dealing} size={size} className={`war-raster-card ${className}`} />
}

export default function WarDuelCrest({ tie = false }) {
    return (
        <svg className={'war-duel-crest ' + (tie ? 'is-tie' : '')} viewBox="0 0 240 180" aria-hidden="true" focusable="false">
            <defs>
                <linearGradient id="war-crest-gold" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#fff2a3" /><stop offset=".42" stopColor="#d59b36" /><stop offset="1" stopColor="#704019" />
                </linearGradient>
                <linearGradient id="war-crest-steel" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#e9fff6" /><stop offset=".5" stopColor="#71c6ac" /><stop offset="1" stopColor="#175347" />
                </linearGradient>
                <filter id="war-crest-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
            </defs>
            <path d="M120 155 C70 143 38 118 38 73 V38 H202 V73 C202 118 170 143 120 155Z" fill="rgba(6,35,31,.82)" stroke="url(#war-crest-gold)" strokeWidth="3" />
            <path d="M65 23 L101 116" stroke="url(#war-crest-steel)" strokeWidth="13" strokeLinecap="round" filter="url(#war-crest-glow)" />
            <path d="M175 23 L139 116" stroke="url(#war-crest-steel)" strokeWidth="13" strokeLinecap="round" filter="url(#war-crest-glow)" />
            <path d="M53 26 L65 10 L78 25 L91 8 L103 27" fill="none" stroke="url(#war-crest-gold)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M137 27 L149 8 L161 25 L175 10 L187 26" fill="none" stroke="url(#war-crest-gold)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="120" cy="76" r="27" fill="#092b27" stroke="url(#war-crest-gold)" strokeWidth="3" />
            <path d="M120 57 L125 70 L139 70 L128 78 L132 92 L120 84 L108 92 L112 78 L101 70 L115 70 Z" fill="url(#war-crest-gold)" />
            {tie && <circle cx="120" cy="76" r="38" fill="none" stroke="#ff4e63" strokeWidth="3" strokeDasharray="5 8" opacity=".9" />}
        </svg>
    )
}
