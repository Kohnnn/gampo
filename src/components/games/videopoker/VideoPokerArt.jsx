// Procedural casino cabinet artwork for Video Poker.
// Kept local to the game so no shared surface or global SVG asset is changed.

const SUIT_PATHS = {
    S: 'M50 11 C43 25 27 29 27 46 C27 58 37 65 47 59 C44 70 40 78 34 86 H66 C60 78 56 70 53 59 C63 65 73 58 73 46 C73 29 57 25 50 11 Z',
    H: 'M50 84 L17 47 C-1 27 13 10 31 14 C40 16 46 24 50 31 C54 24 60 16 69 14 C87 10 101 27 83 47 Z',
    D: 'M50 8 L84 50 L50 92 L16 50 Z',
    C: 'M67 31 C62 21 51 16 41 21 C32 25 31 35 37 42 C26 42 17 50 17 62 C17 75 29 84 41 80 C45 87 55 87 59 80 C71 84 83 75 83 62 C83 50 74 42 63 42 C69 35 69 34 67 31 Z',
}

export function PokerSuitArt({ suit = 'S', rank = '' }) {
    const path = SUIT_PATHS[suit] || SUIT_PATHS.S
    const court = ['J', 'Q', 'K'].includes(rank)
    return (
        <svg className="vp-suit-art" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
            <defs>
                <linearGradient id={'vp-suit-fill-' + suit + '-' + rank} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor={suit === 'H' || suit === 'D' ? '#ff5f76' : '#a8ffda'} />
                    <stop offset="1" stopColor={suit === 'H' || suit === 'D' ? '#a30d3f' : '#0a7266'} />
                </linearGradient>
                <filter id={'vp-suit-glow-' + suit + '-' + rank} x="-40%" y="-40%" width="180%" height="180%">
                    <feGaussianBlur stdDeviation="2.5" result="blur" />
                    <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
            </defs>
            <path d={path} fill={'url(#vp-suit-fill-' + suit + '-' + rank + ')'} stroke="#eaffdc" strokeWidth="2" filter={'url(#vp-suit-glow-' + suit + '-' + rank + ')'} />
            {court && (
                <path d="M25 21 L36 11 L50 22 L64 11 L75 21 L70 34 H30 Z" fill="#ffe28a" stroke="#6b3e1d" strokeWidth="2" />
            )}
        </svg>
    )
}

export function VideoPokerPaytableRail({ active, activeMultiplier = 0 }) {
    const tiers = ['Royal Flush', 'Straight Flush', 'Four Kind', 'Full House', 'Flush', 'Straight', 'Three Kind', 'Two Pair', 'Jacks or Better']
    return (
        <div className="vp-led-rail" aria-label="Live Video Poker paytable">
            {tiers.map(tier => {
                const activeTier = active === tier
                const row = {
                    'Royal Flush': 250,
                    'Straight Flush': 50,
                    'Four Kind': 25,
                    'Full House': 9,
                    Flush: 6,
                    Straight: 4,
                    'Three Kind': 3,
                    'Two Pair': 2,
                    'Jacks or Better': 1,
                }[tier]
                return (
                    <span key={tier} className={'vp-led ' + (activeTier ? 'active' : '')} aria-current={activeTier ? 'true' : undefined}>
                        <small>{tier}</small>
                        <strong>{row}×</strong>
                        {activeTier && <em>{activeMultiplier || row}× live</em>}
                    </span>
                )
            })}
        </div>
    )
}
