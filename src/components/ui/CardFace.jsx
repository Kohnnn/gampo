import { motion, useReducedMotion } from 'framer-motion'

import './card-face.css'

const RANK_ALIASES = {
    1: 'ace',
    10: '10',
    T: '10',
    t: '10',
    J: 'jack',
    j: 'jack',
    Q: 'queen',
    q: 'queen',
    K: 'king',
    k: 'king',
    A: 'ace',
    a: 'ace',
}

const RANK_LABELS = {
    ace: 'Ace',
    king: 'King',
    queen: 'Queen',
    jack: 'Jack',
}

const SUIT_ALIASES = {
    '♠': 'spades',
    S: 'spades',
    s: 'spades',
    spade: 'spades',
    spades: 'spades',
    '♥': 'hearts',
    H: 'hearts',
    h: 'hearts',
    heart: 'hearts',
    hearts: 'hearts',
    '♦': 'diamonds',
    D: 'diamonds',
    d: 'diamonds',
    diamond: 'diamonds',
    diamonds: 'diamonds',
    '♣': 'clubs',
    C: 'clubs',
    c: 'clubs',
    club: 'clubs',
    clubs: 'clubs',
}

const SUIT_COLORS = {
    spades: 'black',
    clubs: 'black',
    hearts: 'red',
    diamonds: 'red',
}

function normalizeRank(rank) {
    const value = String(rank ?? '').trim()
    if (RANK_ALIASES[value] || RANK_ALIASES[Number(value)]) return RANK_ALIASES[value] || RANK_ALIASES[Number(value)]
    if (/^[2-9]$/.test(value)) return value
    return value.toLowerCase() || '2'
}

function normalizeSuit(suit) {
    const value = String(suit ?? '').trim()
    return SUIT_ALIASES[value] || SUIT_ALIASES[value.toLowerCase()] || 'spades'
}

function rankLabel(rankKey) {
    return RANK_LABELS[rankKey] || rankKey
}

function cardMotion(reducedMotion, dealing) {
    if (reducedMotion || !dealing) return { initial: false, animate: { opacity: 1, y: 0, scale: 1, rotateY: 0 }, transition: { duration: 0 } }
    return {
        initial: { opacity: 0, y: -26, scale: 0.9, rotateY: 90 },
        animate: { opacity: 1, y: 0, scale: 1, rotateY: 0 },
        transition: { type: 'spring', stiffness: 360, damping: 26 },
    }
}

export default function CardFace({ rank, suit, hidden = false, dealing = false, size = 'md', className = '' }) {
    const reducedMotion = useReducedMotion()
    if (hidden) return <CardBack size={size} className={className} dealing={dealing} />
    const rankKey = normalizeRank(rank)
    const suitKey = normalizeSuit(suit)
    const rankText = rankLabel(rankKey)
    const label = `${rankText} of ${suitKey}`
    const motionProps = cardMotion(reducedMotion, dealing)

    return (
        <motion.span
            className={`gampo-card gampo-card-face ${SUIT_COLORS[suitKey]} size-${size} ${dealing ? 'dealing' : ''} ${className}`}
            role="img"
            aria-label={label}
            {...motionProps}
        >
            <img
                className="gampo-card-art"
                src={`/assets/cards/deck/${rankKey}_of_${suitKey}.svg`}
                alt={label}
                draggable="false"
            />
        </motion.span>
    )
}

export function CardBack({ size = 'md', className = '', dealing = false }) {
    const reducedMotion = useReducedMotion()
    const motionProps = cardMotion(reducedMotion, dealing)
    return (
        <motion.span
            className={`gampo-card gampo-card-back size-${size} ${dealing ? 'dealing' : ''} ${className}`}
            role="img"
            aria-label="Face-down playing card"
            {...motionProps}
        >
            <img className="gampo-card-back-image" src="/assets/games/cards/card-back-lux.webp" alt="" draggable="false" />
        </motion.span>
    )
}

export { normalizeRank, normalizeSuit }
