import { motion } from 'framer-motion'
import type { CSSProperties } from 'react'

export interface PlayingCardProps {
  rank: string
  suit: 'clubs' | 'diamonds' | 'hearts' | 'spades' | string
  faceUp?: boolean
  winning?: boolean
  dealDelay?: number
  className?: string
  style?: CSSProperties
  onClick?: () => void
}
const suitGlyph: Record<string, string> = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' }
const suitColor: Record<string, string> = { diamonds: '#b4232e', hearts: '#b4232e', clubs: '#10151d', spades: '#10151d' }

export function PlayingCard({ rank, suit, faceUp = true, winning = false, dealDelay = 0, className, style, onClick }: PlayingCardProps) {
  const glyph = suitGlyph[suit] ?? suit.slice(0, 1).toUpperCase(); const color = suitColor[suit] ?? '#10151d'
  return <motion.button type="button" aria-label={`${rank} of ${suit}`} onClick={onClick} className={`relative block aspect-[0.714] w-20 [perspective:900px] ${className ?? ''}`} style={style} initial={{ opacity: 0, y: -26, rotateZ: -4, scale: 0.82 }} animate={{ opacity: 1, y: 0, rotateZ: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 280, damping: 20, delay: dealDelay }}>
    <motion.span className="absolute inset-0 block [transform-style:preserve-3d]" animate={{ rotateY: faceUp ? 0 : 180 }} transition={{ type: 'spring', stiffness: 220, damping: 24 }}>
      <span className={`absolute inset-0 flex flex-col justify-between rounded-xl border border-[#e7d8ac] bg-[#f8f3e7] p-2 text-left shadow-xl [backface-visibility:hidden] ${winning ? 'ring-2 ring-[#f5c451] shadow-[0_0_24px_rgba(245,196,81,0.75)]' : ''}`} style={{ color }}>
        <span className="text-sm font-bold leading-none">{rank}<span className="ml-0.5 text-[0.72em]">{glyph}</span></span><span className="self-center text-4xl leading-none">{glyph}</span><span className="rotate-180 self-end text-sm font-bold leading-none">{rank}<span className="ml-0.5 text-[0.72em]">{glyph}</span></span>
      </span>
      <span className="absolute inset-0 overflow-hidden rounded-xl border border-[#d2ae58] bg-[#6c2432] [backface-visibility:hidden] [transform:rotateY(180deg)]"><img src="/assets/games/cards/card-back-lux.webp" alt="" className="h-full w-full object-cover" draggable={false} /></span>
    </motion.span>
  </motion.button>
}
export const CardDeckView = PlayingCard
export default CardDeckView
