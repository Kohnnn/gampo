import { motion } from 'framer-motion'
import type { CSSProperties } from 'react'
import { useWalletStore } from '../../core/walletStore'

export interface PlayingCardProps {
  rank: string
  suit: 'clubs' | 'diamonds' | 'hearts' | 'spades' | string
  faceUp?: boolean
  winning?: boolean
  dealDelay?: number
  turbo?: boolean
  className?: string
  style?: CSSProperties
  onClick?: () => void
}

const suitGlyph: Record<string, string> = {
  clubs: '♣',
  diamonds: '♦',
  hearts: '♥',
  spades: '♠',
}

const suitColor: Record<string, string> = {
  diamonds: '#b4232e',
  hearts: '#b4232e',
  clubs: '#10151d',
  spades: '#10151d',
}

const rankAssetMap: Record<string, string> = {
  A: 'ace',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  '6': '6',
  '7': '7',
  '8': '8',
  '9': '9',
  '10': '10',
  T: '10',
  J: 'jack',
  Q: 'queen',
  K: 'king',
}

const validSuits = new Set(['clubs', 'diamonds', 'hearts', 'spades'])

export function getCardAssetPath(rank: string, suit: string): string | null {
  const mappedRank = rankAssetMap[String(rank).toUpperCase()]
  const mappedSuit = String(suit).toLowerCase()
  if (!mappedRank || !validSuits.has(mappedSuit)) return null
  return `/assets/cards/deck/${mappedRank}_of_${mappedSuit}.svg`
}

export function PlayingCard({
  rank,
  suit,
  faceUp = true,
  winning = false,
  dealDelay = 0,
  turbo,
  className,
  style,
  onClick,
}: PlayingCardProps) {
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const isTurbo = turbo ?? storeTurbo
  const glyph = suitGlyph[suit] ?? suit.slice(0, 1).toUpperCase()
  const color = suitColor[suit] ?? '#10151d'
  const assetPath = getCardAssetPath(rank, suit)

  return (
    <motion.button
      type="button"
      aria-label={`${rank} of ${suit}`}
      onClick={onClick}
      className={`relative block aspect-[0.714] w-20 [perspective:900px] ${className ?? ''}`}
      style={style}
      initial={isTurbo ? { opacity: 0, y: -10, scale: 0.94 } : { opacity: 0, y: -26, rotateZ: -4, scale: 0.82 }}
      animate={{ opacity: 1, y: 0, rotateZ: 0, scale: 1 }}
      transition={
        isTurbo
          ? { duration: 0.12, delay: dealDelay * 0.25 }
          : { type: 'spring', stiffness: 280, damping: 20, delay: dealDelay }
      }
    >
      <motion.span
        className="absolute inset-0 block [transform-style:preserve-3d]"
        animate={{ rotateY: faceUp ? 0 : 180 }}
        transition={
          isTurbo
            ? { duration: 0.12 }
            : { type: 'spring', stiffness: 220, damping: 24 }
        }
      >
        <span
          className={`absolute inset-0 overflow-hidden rounded-xl border border-[#e7d8ac] bg-[#fcfaf5] shadow-[0_12px_28px_rgba(0,0,0,0.45)] [backface-visibility:hidden] ${
            winning ? 'ring-2 ring-[var(--accent-gold)] shadow-[0_0_26px_rgba(255,206,0,0.65)]' : ''
          }`}
          style={{ color }}
        >
          {assetPath ? (
            <img
              src={assetPath}
              alt={`${rank} of ${suit}`}
              className="h-full w-full object-contain p-[3px]"
              draggable={false}
            />
          ) : (
            <span className="flex h-full w-full flex-col justify-between p-2 text-left">
              <span className="text-sm font-bold leading-none">
                {rank}
                <span className="ml-0.5 text-[0.72em]">{glyph}</span>
              </span>
              <span className="self-center text-4xl leading-none">{glyph}</span>
              <span className="rotate-180 self-end text-sm font-bold leading-none">
                {rank}
                <span className="ml-0.5 text-[0.72em]">{glyph}</span>
              </span>
            </span>
          )}
        </span>
        <span className="absolute inset-0 overflow-hidden rounded-xl border border-[#d2ae58] bg-[#6c2432] shadow-[0_12px_28px_rgba(0,0,0,0.45)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
          <img
            src="/assets/games/cards/card-back-lux.webp"
            alt=""
            className="h-full w-full object-cover"
            draggable={false}
          />
        </span>
      </motion.span>
    </motion.button>
  )
}

export const CardDeckView = PlayingCard
export default CardDeckView
