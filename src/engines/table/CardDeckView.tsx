import { motion } from 'framer-motion'
import type { CSSProperties } from 'react'
import { useWalletStore } from '../../core/walletStore'

export interface PlayingCardProps {
  rank: string
  suit: 'clubs' | 'diamonds' | 'hearts' | 'spades' | string
  faceUp?: boolean
  winning?: boolean
  highlighted?: boolean
  outcome?: 'blackjack' | 'win' | 'push' | 'lose'
  dealDelay?: number
  dealFrom?: 'shoe' | 'top'
  peelReveal?: boolean
  size?: 'sm' | 'md' | 'lg'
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
  diamonds: '#c81e3a',
  hearts: '#c81e3a',
  clubs: '#0f172a',
  spades: '#0f172a',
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

const SIZE_CLASSES: Record<NonNullable<PlayingCardProps['size']>, string> = {
  sm: 'h-[104px] w-[74px]',
  md: 'h-[120px] w-[84px] sm:h-[132px] sm:w-[92px]',
  lg: 'h-[132px] w-[92px] sm:h-[144px] sm:w-[100px]',
}

function GoldFiligreeBack({ accent = 'emerald' }: { accent?: 'emerald' | 'crimson' }) {
  const bg =
    accent === 'crimson'
      ? 'from-[#4a1020] via-[#300814] to-[#1d050c]'
      : 'from-[#163638] via-[#0d2428] to-[#08171b]'
  const innerBg = accent === 'crimson' ? 'bg-[#380b18]' : 'bg-[#102b2f]'
  const crestBase = accent === 'crimson' ? 'bg-[#250710]/90' : 'bg-[#0b1a1f]/90'

  return (
    <span
      className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-[11px] border border-[#dfc070]/85 bg-gradient-to-br p-1.5 shadow-[0_14px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,244,205,0.45)] ${bg}`}
    >
      <span
        aria-hidden="true"
        className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-[7px] border border-[#dfc070]/60 ${innerBg}`}
        style={{
          backgroundImage: [
            'radial-gradient(circle at 50% 50%, rgba(250, 228, 166, 0.16) 0%, transparent 68%)',
            'repeating-linear-gradient(45deg, rgba(228, 195, 109, 0.34) 0px, rgba(228, 195, 109, 0.34) 1px, transparent 1px, transparent 8px)',
            'repeating-linear-gradient(-45deg, rgba(228, 195, 109, 0.34) 0px, rgba(228, 195, 109, 0.34) 1px, transparent 1px, transparent 8px)',
          ].join(', '),
        }}
      >
        {/* Inner micro-gilded hairline border */}
        <span className="pointer-events-none absolute inset-[3px] rounded-[5px] border border-[#fae4a6]/30" />

        {/* Subtle glossy corner sheen */}
        <span className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(255,248,220,0.14)_0%,transparent_45%,rgba(0,0,0,0.28)_100%)]" />

        {/* Embossed metallic-gold center diamond crest */}
        <span
          className={`relative flex h-9 w-9 rotate-45 items-center justify-center rounded-[3px] border-[1.5px] border-[#edd080] shadow-[0_4px_14px_rgba(0,0,0,0.55),0_0_12px_rgba(237,208,128,0.28),inset_0_1px_0_rgba(255,248,220,0.45)] ${crestBase}`}
        >
          <span className="flex h-5 w-5 items-center justify-center rounded-[2px] border border-[#fae4a6]/90 bg-[linear-gradient(135deg,#fff5cc_0%,#e4c36d_48%,#9c7224_100%)] shadow-[inset_0_1px_1px_rgba(255,255,255,0.65)]">
            <span className="h-2 w-2 rounded-full bg-[#fffbeb] shadow-[0_0_6px_rgba(255,251,235,0.95)]" />
          </span>
        </span>
      </span>
    </span>
  )
}

export function PlayingCard({
  rank,
  suit,
  faceUp = true,
  winning = false,
  highlighted = false,
  outcome,
  dealDelay = 0,
  dealFrom = 'shoe',
  peelReveal = false,
  size = 'md',
  turbo,
  className,
  style,
  onClick,
}: PlayingCardProps) {
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const isTurbo = turbo ?? storeTurbo
  const glyph = suitGlyph[suit] ?? suit.slice(0, 1).toUpperCase()
  const color = suitColor[suit] ?? '#0f172a'
  const isCourt = ['J', 'Q', 'K', 'A'].includes(String(rank).toUpperCase())

  const ringClass =
    outcome === 'blackjack' || highlighted
      ? 'ring-2 ring-[#f5cf6b] shadow-[0_0_28px_rgba(245,207,107,0.62),0_14px_26px_rgba(0,0,0,0.52)]'
      : winning || outcome === 'win'
        ? 'ring-2 ring-[#10d978] shadow-[0_0_24px_rgba(16,217,120,0.42),0_14px_26px_rgba(0,0,0,0.5)]'
        : outcome === 'lose'
          ? 'ring-2 ring-[#ef4466]/85 shadow-[0_12px_24px_rgba(0,0,0,0.5)]'
          : outcome === 'push'
            ? 'ring-2 ring-[#60a5fa]/90 shadow-[0_12px_24px_rgba(0,0,0,0.5)]'
            : 'shadow-[0_14px_28px_rgba(0,0,0,0.52),0_2px_0_#cbd5e1]'

  const initialMotion = isTurbo
    ? { opacity: 0, x: 20, y: -14, scale: 0.94 }
    : dealFrom === 'shoe'
      ? { opacity: 0, x: 145, y: -108, rotateZ: 14, scale: 0.72 }
      : { opacity: 0, y: -32, rotateZ: -5, scale: 0.82 }

  const flipTransition = isTurbo
    ? { duration: 0.1 }
    : peelReveal
      ? { duration: 0.56, ease: [0.22, 1, 0.36, 1] as const }
      : { type: 'spring' as const, stiffness: 220, damping: 23 }

  return (
    <motion.button
      type="button"
      aria-label={faceUp ? `${rank} of ${suit}` : 'Facedown card'}
      onClick={onClick}
      className={`relative block shrink-0 select-none text-left [perspective:1100px] ${SIZE_CLASSES[size]} ${className ?? ''}`}
      style={style}
      initial={initialMotion}
      animate={{ opacity: 1, x: 0, y: 0, rotateZ: 0, scale: 1 }}
      transition={
        isTurbo
          ? { duration: 0.1, delay: dealDelay * 0.2 }
          : { type: 'spring', stiffness: 265, damping: 23, delay: dealDelay }
      }
    >
      <motion.span
        className="relative block h-full w-full [transform-style:preserve-3d]"
        initial={false}
        animate={{
          rotateY: faceUp ? 0 : 180,
          rotateX: peelReveal && !faceUp ? 12 : 0,
        }}
        transition={flipTransition}
      >
        {/* 3D-Shaded Ivory-White Casino Card Front */}
        <span
          className={`absolute inset-0 flex flex-col justify-between overflow-hidden rounded-[11px] border border-[#e6dec8] bg-gradient-to-br from-[#ffffff] via-[#fcfaf4] to-[#efeae0] p-2 [backface-visibility:hidden] ${ringClass}`}
          style={{ color }}
        >
          {/* Subtle top glossy paper bevel & micro-frame */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[3px] rounded-[8px] border border-[#d6c9a9]/45"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-white/70 to-transparent"
          />

          {/* Top-left rank + suit index */}
          <span className="relative z-10 flex flex-col items-start leading-none">
            <span className="text-[17px] font-black tracking-tight sm:text-[19px]">{rank}</span>
            <span className="mt-0.5 text-[14px] leading-none sm:text-[15px]">{glyph}</span>
          </span>

          {/* Center pip / court crest */}
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {isCourt ? (
              <span className="flex h-12 w-10 flex-col items-center justify-center rounded-lg border border-current/20 bg-current/[0.045]">
                <span className="text-[30px] leading-none">{glyph}</span>
              </span>
            ) : (
              <span className="text-[40px] leading-none opacity-95 drop-shadow-[0_1px_1px_rgba(0,0,0,0.08)] sm:text-[44px]">
                {glyph}
              </span>
            )}
          </span>

          {/* Gold shimmer sweep on Blackjack / highlighted win */}
          {(outcome === 'blackjack' || highlighted) && (
            <motion.span
              aria-hidden="true"
              initial={{ x: '-130%' }}
              animate={{ x: '150%' }}
              transition={{ duration: 1.15, repeat: Infinity, repeatDelay: 1.8, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-y-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-[#fde68a]/45 to-transparent"
            />
          )}

          {/* Bottom-right inverted rank + suit index */}
          <span className="relative z-10 flex rotate-180 flex-col items-start self-end leading-none">
            <span className="text-[17px] font-black tracking-tight sm:text-[19px]">{rank}</span>
            <span className="mt-0.5 text-[14px] leading-none sm:text-[15px]">{glyph}</span>
          </span>
        </span>

        {/* 3D Gold-Filigree Back Face */}
        <span className="absolute inset-0 block [backface-visibility:hidden] [transform:rotateY(180deg)]">
          <GoldFiligreeBack accent={peelReveal ? 'crimson' : 'emerald'} />
        </span>
      </motion.span>
    </motion.button>
  )
}

export const CardDeckView = PlayingCard
export default CardDeckView
