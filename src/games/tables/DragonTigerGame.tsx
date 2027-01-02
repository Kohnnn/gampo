import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Crown,
  Eye,
  Flame,
  RotateCcw,
  Shield,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, round2 } from '../../core/format'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextFloat } from '../../core/rng'
import type { BetResult, GameSlug } from '../../core/types'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { ChipStack, chipDenominationForAmount } from '../../engines/table/ChipStack'

const GAME_SLUG = 'dragon-tiger' as GameSlug
const BASE_RTP_PCT = 96.27
const SHOE_DECKS = 8
const SHOE_TOTAL_CARDS = SHOE_DECKS * 52
const SHOE_RESHUFFLE_CUT = 52
const MAX_ROAD_ROWS = 6

export type DtSuit = 'spades' | 'hearts' | 'diamonds' | 'clubs'
export type DtRank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K'
export type DtSpotId = 'dragon' | 'tiger' | 'tie' | 'suitedTie'
export type DtOutcome = 'dragon' | 'tiger' | 'tie' | 'suitedTie'

export interface DtCard {
  rank: DtRank
  suit: DtSuit
  strength: number // Ace = 1 (lowest) ... King = 13 (highest)
}

export interface DtCoup {
  id: string
  coupNumber: number
  dragon: DtCard
  tiger: DtCard
  outcome: DtOutcome
  totalStake: number
  totalReturn: number
  net: number
}

export interface DtBigRoadCell {
  col: number
  row: number
  winner: 'dragon' | 'tiger'
  ties: number
  hasSuitedTie: boolean
  coup: DtCoup
}

type SpotBets = Record<DtSpotId, number>

interface QuickStakePreset {
  label: string
  amount: number
  isPct?: boolean
}

const SUITS: readonly DtSuit[] = ['spades', 'hearts', 'diamonds', 'clubs']
const RANKS: readonly DtRank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']

const SUIT_GLYPH: Record<DtSuit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

const EMPTY_BETS: SpotBets = {
  dragon: 0,
  tiger: 0,
  tie: 0,
  suitedTie: 0,
}

function createEightDeckShoe(shoeIndex: number): DtCard[] {
  const cards: DtCard[] = []
  for (let d = 0; d < SHOE_DECKS; d += 1) {
    for (const suit of SUITS) {
      for (let r = 0; r < RANKS.length; r += 1) {
        cards.push({
          rank: RANKS[r],
          suit,
          strength: r + 1,
        })
      }
    }
  }
  // Provably-fair Fisher-Yates shuffle exclusively powered by nextFloat
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const u = nextFloat(`dragon-tiger:shoe:${shoeIndex}:${i}`)
    const j = Math.floor(u * (i + 1))
    const tmp = cards[i]
    cards[i] = cards[j]
    cards[j] = tmp
  }
  return cards
}

function getAdaptiveQuickStakes(balance: number): QuickStakePreset[] {
  const safeCap = Math.max(1, balance)
  const raw: QuickStakePreset[] =
    balance >= 1_000_000
      ? [
          { label: '1K', amount: 1_000 },
          { label: '10K', amount: 10_000 },
          { label: '50K', amount: 50_000 },
          { label: '100K', amount: 100_000 },
          { label: '1%', amount: Math.max(1, Math.round(balance * 0.01)), isPct: true },
          { label: '5%', amount: Math.max(1, Math.round(balance * 0.05)), isPct: true },
        ]
      : [
          { label: '10', amount: 10 },
          { label: '50', amount: 50 },
          { label: '250', amount: 250 },
          { label: '1K', amount: 1_000 },
        ]

  return raw.map((item) => ({
    ...item,
    amount: round2(Math.min(safeCap, Math.max(1, item.amount))),
  }))
}

/**
 * Authentic Macau VIP Big Road layout:
 * - 6 rows tall; matching winner descends a column, turning right (dragon tail) if blocked.
 * - Winner flip starts a new column at row 0.
 * - Ties & Suited Ties attach a green diagonal slash (and gold star for Suited Tie) to the latest cell.
 */
export function buildDragonTigerBigRoad(
  history: readonly DtCoup[],
  maxRows = MAX_ROAD_ROWS,
): DtBigRoadCell[] {
  const cells: DtBigRoadCell[] = []
  const occupied = new Set<string>()
  let lastWinner: 'dragon' | 'tiger' | null = null
  let baseCol = -1
  let curCol = 0
  let curRow = 0

  for (const coup of history) {
    if (coup.outcome === 'tie' || coup.outcome === 'suitedTie') {
      if (cells.length > 0) {
        const tail = cells[cells.length - 1]
        cells[cells.length - 1] = {
          ...tail,
          ties: tail.ties + 1,
          hasSuitedTie: tail.hasSuitedTie || coup.outcome === 'suitedTie',
        }
      }
      continue
    }

    if (lastWinner === null) {
      baseCol = 0
      curCol = 0
      curRow = 0
    } else if (coup.outcome === lastWinner) {
      const nextRow = curRow + 1
      if (nextRow < maxRows && !occupied.has(`${curCol}:${nextRow}`)) {
        curRow = nextRow
      } else {
        curCol += 1
      }
    } else {
      baseCol += 1
      while (occupied.has(`${baseCol}:0`)) baseCol += 1
      curCol = baseCol
      curRow = 0
    }

    lastWinner = coup.outcome
    occupied.add(`${curCol}:${curRow}`)
    cells.push({
      col: curCol,
      row: curRow,
      winner: coup.outcome,
      ties: 0,
      hasSuitedTie: false,
      coup,
    })
  }

  return cells
}

/**
 * Computes classic Macau VIP derived road predictions (Big Eye, Small Road, Cockroach Pig)
 * for hypothetical next Dragon or Tiger result ("Ask the Road").
 */
function computeRoadPrediction(
  history: readonly DtCoup[],
  hypothetical: 'dragon' | 'tiger',
): { bigEye: 'red' | 'blue' | null; small: 'red' | 'blue' | null; cockroach: 'red' | 'blue' | null } {
  const sequence: Array<'dragon' | 'tiger'> = []
  for (const c of history) {
    if (c.outcome === 'dragon' || c.outcome === 'tiger') sequence.push(c.outcome)
  }
  sequence.push(hypothetical)

  const streakLengths: number[] = []
  let last: 'dragon' | 'tiger' | null = null
  for (const side of sequence) {
    if (last === null || side !== last) {
      streakLengths.push(1)
    } else {
      streakLengths[streakLengths.length - 1] += 1
    }
    last = side
  }

  const c = streakLengths.length - 1
  const r = streakLengths[c] - 1

  const evalDerived = (offset: number): 'red' | 'blue' | null => {
    if (c < offset || (c === offset && r < 1)) return null
    if (r === 0) {
      if (c < offset + 1) return null
      return streakLengths[c - 1] === streakLengths[c - 1 - offset] ? 'red' : 'blue'
    }
    const compareLen = streakLengths[c - offset] ?? 0
    return compareLen > r || compareLen <= r - 1 ? 'red' : 'blue'
  }

  return {
    bigEye: evalDerived(1),
    small: evalDerived(2),
    cockroach: evalDerived(3),
  }
}

function DragonCrestMedallion({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border border-[#fb7185]/80 bg-[radial-gradient(circle_at_35%_25%,rgba(251,113,133,0.35),rgba(34,7,14,0.95)_75%)] text-[#fb7185] shadow-[0_0_14px_rgba(244,63,94,0.45),inset_0_1px_0_rgba(254,240,138,0.35)] ${className}`}
    >
      <Flame className="h-3.5 w-3.5" />
    </span>
  )
}

function TigerCrestMedallion({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border border-[#34d399]/80 bg-[radial-gradient(circle_at_35%_25%,rgba(52,211,153,0.35),rgba(5,32,23,0.95)_75%)] text-[#34d399] shadow-[0_0_14px_rgba(16,185,129,0.45),inset_0_1px_0_rgba(254,240,138,0.35)] ${className}`}
    >
      <Zap className="h-3.5 w-3.5" />
    </span>
  )
}

interface ObsidianLuxuryCardProps {
  card: DtCard | null
  side: 'dragon' | 'tiger'
  faceUp: boolean
  peeling?: boolean
  isWinner: boolean
  isTie: boolean
  isSuitedTie: boolean
  dealSeq: number
  fast: boolean
  reducedMotion: boolean
}

function ObsidianLuxuryCard({
  card,
  side,
  faceUp,
  peeling = false,
  isWinner,
  isTie,
  isSuitedTie,
  dealSeq,
  fast,
  reducedMotion,
}: ObsidianLuxuryCardProps) {
  const [peelBoost, setPeelBoost] = useState(false)
  useEffect(() => {
    if (!peeling || faceUp) setPeelBoost(false)
  }, [faceUp, peeling])

  const isCrimsonSuit = card ? card.suit === 'hearts' || card.suit === 'diamonds' : false
  const glyph = card ? SUIT_GLYPH[card.suit] : '✦'
  const isDragon = side === 'dragon'
  const isActivelyPeeling = Boolean(peeling && !faceUp && card)
  const peelPx = peelBoost ? 68 : 54

  if (!card) {
    return (
      <div
        className={`relative flex h-[142px] w-[100px] flex-col items-center justify-center rounded-[14px] border-2 border-dashed sm:h-[168px] sm:w-[118px] ${
          isDragon
            ? 'border-[#f43f5e]/40 bg-[#1a0810]/65'
            : 'border-[#10b981]/40 bg-[#071c17]/65'
        }`}
      >
        <span
          className={`text-[10px] font-black uppercase tracking-[0.22em] ${
            isDragon ? 'text-[#fda4af]/65' : 'text-[#6ee7b7]/65'
          }`}
        >
          {isDragon ? 'DRAGON' : 'TIGER'}
        </span>
        <span className="mt-1 text-[9px] font-semibold text-[#d4af37]/50">A=1 · K=13</span>
      </div>
    )
  }

  const ringStyles = isSuitedTie
    ? 'ring-2 ring-[#fde047] shadow-[0_0_38px_rgba(253,224,71,0.72),0_18px_36px_rgba(0,0,0,0.65)]'
    : isTie
      ? 'ring-2 ring-[#f59e0b] shadow-[0_0_30px_rgba(245,158,11,0.58),0_18px_34px_rgba(0,0,0,0.65)]'
      : isWinner
        ? isDragon
          ? 'ring-2 ring-[#fb7185] shadow-[0_0_36px_rgba(244,63,94,0.62),0_18px_36px_rgba(0,0,0,0.68)]'
          : 'ring-2 ring-[#34d399] shadow-[0_0_36px_rgba(16,185,129,0.62),0_18px_36px_rgba(0,0,0,0.68)]'
        : 'shadow-[0_16px_32px_rgba(0,0,0,0.62)]'

  return (
    <motion.div
      key={`${dealSeq}-${side}`}
      initial={
        reducedMotion
          ? { opacity: 0.6 }
          : fast
            ? { opacity: 0, y: -16, scale: 0.92 }
            : { opacity: 0, x: isDragon ? 90 : -90, y: -88, rotateZ: isDragon ? -10 : 10, scale: 0.72 }
      }
      animate={{
        opacity: 1,
        x: 0,
        y: isActivelyPeeling && !reducedMotion ? -6 : 0,
        rotateZ: isActivelyPeeling && !reducedMotion ? (isDragon ? -2.5 : 2.5) : 0,
        scale: isActivelyPeeling ? 1.06 : isWinner && faceUp ? 1.04 : 1,
      }}
      transition={
        reducedMotion || fast
          ? { duration: 0.14 }
          : { type: 'spring', stiffness: 260, damping: 22 }
      }
      onClick={() => {
        if (isActivelyPeeling) {
          playSound('card')
          setPeelBoost(true)
        }
      }}
      onMouseEnter={() => {
        if (isActivelyPeeling) setPeelBoost(true)
      }}
      style={{ animationDelay: reducedMotion || fast ? '0ms' : isDragon ? '0ms' : '110ms' }}
      className={`card-3d-deal relative h-[142px] w-[100px] shrink-0 select-none [perspective:1200px] sm:h-[168px] sm:w-[118px] ${
        isActivelyPeeling ? 'cursor-pointer' : ''
      }`}
      aria-label={faceUp ? `${side} card: ${card.rank} of ${card.suit} (strength ${card.strength})` : `${side} facedown card`}
    >
      <motion.div
        className="relative h-full w-full [transform-style:preserve-3d]"
        initial={false}
        animate={{
          rotateY: faceUp ? 0 : isActivelyPeeling && !reducedMotion ? (isDragon ? 168 : 192) : 180,
          rotateX: isActivelyPeeling && !reducedMotion ? 8 : 0,
        }}
        transition={
          reducedMotion
            ? { duration: 0.08 }
            : fast
              ? { duration: 0.16, ease: 'easeOut' }
              : { type: 'spring', stiffness: 205, damping: 21 }
        }
      >
        {/* Obsidian & Imperial Gold Luxury Card Front */}
        <div
          className={`absolute inset-0 flex flex-col justify-between overflow-hidden rounded-[14px] border border-[#e5c158]/85 bg-gradient-to-br from-[#171d26] via-[#0e131b] to-[#080b10] p-2.5 [backface-visibility:hidden] ${ringStyles} ${
            (isWinner || isTie || isSuitedTie) && faceUp ? 'card-3d-win-glow' : ''
          }`}
        >
          {/* Gilded inner filigree frame */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[4px] rounded-[10px] border border-[#e5c158]/35"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-[#f5d57a]/12 to-transparent"
          />

          {/* Top-left rank & suit */}
          <div
            className={`relative z-10 flex flex-col items-start leading-none ${
              isCrimsonSuit ? 'text-[#fb7185]' : 'text-[#f8e7b5]'
            }`}
          >
            <span className="text-xl font-black tracking-tight sm:text-2xl">{card.rank}</span>
            <span className="mt-0.5 text-base leading-none sm:text-lg">{glyph}</span>
          </div>

          {/* Center glowing suit medallion */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className={`flex h-14 w-12 flex-col items-center justify-center rounded-xl border sm:h-16 sm:w-14 ${
                isCrimsonSuit
                  ? 'border-[#fb7185]/40 bg-[#fb7185]/10 text-[#fb7185]'
                  : 'border-[#e5c158]/40 bg-[#e5c158]/10 text-[#fde68a]'
              }`}
            >
              <span className="text-[36px] leading-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] sm:text-[42px]">
                {glyph}
              </span>
            </div>
          </div>

          {/* Shimmer sweep on win or tie */}
          {!reducedMotion && (isWinner || isTie || isSuitedTie) && faceUp && (
            <motion.span
              aria-hidden="true"
              initial={{ x: '-140%' }}
              animate={{ x: '160%' }}
              transition={{ duration: 1.05, repeat: Infinity, repeatDelay: 1.6, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-y-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-[#fde68a]/35 to-transparent"
            />
          )}

          {/* Bottom-right inverted rank & suit */}
          <div
            className={`relative z-10 flex rotate-180 flex-col items-start self-end leading-none ${
              isCrimsonSuit ? 'text-[#fb7185]' : 'text-[#f8e7b5]'
            }`}
          >
            <span className="text-xl font-black tracking-tight sm:text-2xl">{card.rank}</span>
            <span className="mt-0.5 text-base leading-none sm:text-lg">{glyph}</span>
          </div>
        </div>

        {/* Imperial Obsidian-Gold Embossed Back Face (Zero-SVG Luxury Art) */}
        <div
          className={`absolute inset-0 flex items-center justify-center overflow-hidden rounded-[14px] border bg-gradient-to-br from-[#231018] via-[#101c1a] to-[#081210] p-1 [backface-visibility:hidden] [transform:rotateY(180deg)] ${
            isActivelyPeeling
              ? 'border-[#fde047] shadow-[0_0_32px_rgba(253,224,71,0.55),0_18px_36px_rgba(0,0,0,0.72)]'
              : 'border-[#e5c158]/90 shadow-[0_16px_32px_rgba(0,0,0,0.62)]'
          }`}
        >
          <div className="relative h-full w-full overflow-hidden rounded-[10px] border border-[#e5c158]/60 bg-[#0a1614]">
            <img
              src="/assets/games/cards/card-back-lux.webp"
              alt=""
              aria-hidden="true"
              draggable={false}
              className="h-full w-full object-cover opacity-90"
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 ${
                isDragon
                  ? 'bg-gradient-to-b from-[#4c0d1f]/35 via-transparent to-[#23060f]/55'
                  : 'bg-gradient-to-b from-[#093829]/35 via-transparent to-[#041d15]/55'
              }`}
            />
          </div>

          {/* Interactive VIP Card-Squeeze Corner Peel Flourish */}
          <AnimatePresence>
            {isActivelyPeeling && (
              <>
                <motion.span
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="pointer-events-none absolute top-2 rounded-full border border-[#fde047]/80 bg-[#071410]/90 px-2 py-0.5 text-[8px] font-black uppercase tracking-[0.18em] text-[#fef08a] shadow"
                >
                  Squeeze Peel
                </motion.span>

                {/* Revealed Suit Corner Peeking Beneath Curled Card Edge */}
                <motion.div
                  initial={{ width: 6, height: 6, opacity: 0.7 }}
                  animate={{ width: peelPx, height: peelPx, opacity: 1 }}
                  exit={{ width: 0, height: 0, opacity: 0 }}
                  transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                  className={`pointer-events-none absolute bottom-0 overflow-hidden ${
                    isDragon ? 'left-0' : 'right-0'
                  }`}
                >
                  {/* Under-corner revealing true obsidian card front + real suit pip */}
                  <div
                    className="absolute inset-0 flex items-end bg-gradient-to-br from-[#1b222e] to-[#0a0e14] p-1.5"
                    style={{
                      clipPath: isDragon
                        ? 'polygon(0 0, 100% 100%, 0 100%)'
                        : 'polygon(100% 0, 100% 100%, 0 100%)',
                    }}
                  >
                    <span
                      className={`text-lg font-black leading-none drop-shadow-[0_0_8px_rgba(253,224,71,0.55)] sm:text-xl ${
                        isDragon ? 'ml-0.5' : 'ml-auto mr-0.5'
                      } ${isCrimsonSuit ? 'text-[#fb7185]' : 'text-[#fef08a]'}`}
                    >
                      {glyph}
                    </span>
                  </div>

                  {/* Curled Metallic Gold-Linen Fold Flap Casting Diagonal Crease */}
                  <div
                    className="absolute inset-0 shadow-[-4px_-4px_12px_rgba(0,0,0,0.75)]"
                    style={{
                      clipPath: isDragon
                        ? 'polygon(0 0, 100% 0, 100% 100%)'
                        : 'polygon(0 0, 100% 0, 0 100%)',
                      background: isDragon
                        ? 'linear-gradient(225deg, #fef08a 0%, #c89b3c 32%, #23141b 78%)'
                        : 'linear-gradient(135deg, #fef08a 0%, #c89b3c 32%, #0c2620 78%)',
                    }}
                  />
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  )
}

export function DragonTigerGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const shoeNumberRef = useRef(1)
  const [shoeNumber, setShoeNumber] = useState(1)
  const [shoe, setShoe] = useState<DtCard[]>(() => createEightDeckShoe(1))
  const shoeRef = useRef<DtCard[]>(shoe)

  const [turboDeal, setTurboDeal] = useState<boolean>(() => storeTurbo)
  const [squeezeMode, setSqueezeMode] = useState<boolean>(false)
  useEffect(() => {
    setTurboDeal(storeTurbo)
    if (storeTurbo) setSqueezeMode(false)
  }, [storeTurbo])
  const isFast = turboDeal && !squeezeMode

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])
  const [selectedChip, setSelectedChip] = useState<number>(() => (balance >= 1_000_000 ? 10_000 : 10))
  const [bets, setBets] = useState<SpotBets>(EMPTY_BETS)
  const [lockedRoundBets, setLockedRoundBets] = useState<SpotBets | null>(null)
  const [lastBets, setLastBets] = useState<SpotBets | null>(null)

  const [dealing, setDealing] = useState(false)
  const [dealSeq, setDealSeq] = useState(0)
  const [dragonCard, setDragonCard] = useState<DtCard | null>(null)
  const [tigerCard, setTigerCard] = useState<DtCard | null>(null)
  const [dragonRevealed, setDragonRevealed] = useState(false)
  const [tigerRevealed, setTigerRevealed] = useState(false)
  const [dragonPeeling, setDragonPeeling] = useState(false)
  const [tigerPeeling, setTigerPeeling] = useState(false)
  const [settledOutcome, setSettledOutcome] = useState<DtOutcome | null>(null)
  const [lastPayoutDelta, setLastPayoutDelta] = useState<{ totalReturn: number; net: number; halfBack: boolean } | null>(null)

  const [coups, setCoups] = useState<DtCoup[]>([])
  const coupSeqRef = useRef(0)
  const [selectedCoup, setSelectedCoup] = useState<DtCoup | null>(null)
  const [previewSide, setPreviewSide] = useState<'dragon' | 'tiger' | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [message, setMessage] = useState('Stack GC on Dragon, Tiger, Tie, or Suited Tie to deal')
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const winStreakRef = useRef(0)

  const timersRef = useRef<number[]>([])
  const dealingRef = useRef(false)
  dealingRef.current = dealing

  // Keep selectedChip sensible when bankroll crosses 1M GC tier
  useEffect(() => {
    if (quickStakes.length === 0) return
    const exists = quickStakes.some((q) => Math.abs(q.amount - selectedChip) < 0.01)
    if (!exists && (selectedChip > balance || (balance >= 1_000_000 && selectedChip < 1_000))) {
      setSelectedChip(quickStakes[0].amount)
    }
  }, [balance, quickStakes, selectedChip])

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const totalStaged = useMemo(
    () => round2(bets.dragon + bets.tiger + bets.tie + bets.suitedTie),
    [bets],
  )
  const remainingBankroll = useMemo(
    () => round2(Math.max(0, balance - totalStaged)),
    [balance, totalStaged],
  )

  // Payout multipliers (authentic 96.27% Strict RTP, gently respecting Balanced/Lucky mode)
  const mainMult = useMemo(() => oddsPayoutMultiplier(2, 0.9627, oddsMode), [oddsMode])
  const tieMult = useMemo(() => oddsPayoutMultiplier(12, 0.9627, oddsMode), [oddsMode])
  const suitedTieMult = useMemo(() => oddsPayoutMultiplier(51, 0.9627, oddsMode), [oddsMode])

  const addChipToSpot = useCallback(
    (spot: DtSpotId) => {
      if (dealingRef.current) return
      const liveBalance = walletStore.getState().balance
      const currentTotal = round2(bets.dragon + bets.tiger + bets.tie + bets.suitedTie)
      const available = round2(Math.max(0, liveBalance - currentTotal))
      if (available < 1) {
        playSound('lose')
        setMessage('Bankroll fully staged · Deal hand or adjust chips')
        return
      }
      const addAmount = round2(Math.min(selectedChip, available))
      triggerHaptic('tap')
      playSound('chip')
      setBets((prev) => ({
        ...prev,
        [spot]: round2(prev[spot] + addAmount),
      }))
      setSettledOutcome(null)
    },
    [bets, selectedChip],
  )

  const clearSpot = useCallback((spot: DtSpotId) => {
    if (dealingRef.current) return
    playSound('click')
    setBets((prev) => ({ ...prev, [spot]: 0 }))
  }, [])

  const handleClear = useCallback(() => {
    if (dealingRef.current) return
    playSound('click')
    setBets(EMPTY_BETS)
    setMessage('Felt cleared · Tap any spot to place a bet')
  }, [])

  const handleDouble = useCallback(() => {
    if (dealingRef.current) return
    const currentTotal = round2(bets.dragon + bets.tiger + bets.tie + bets.suitedTie)
    if (currentTotal <= 0) return
    const liveBalance = walletStore.getState().balance
    if (currentTotal * 2 <= liveBalance) {
      playSound('chip')
      setBets({
        dragon: round2(bets.dragon * 2),
        tiger: round2(bets.tiger * 2),
        tie: round2(bets.tie * 2),
        suitedTie: round2(bets.suitedTie * 2),
      })
      setMessage(`Doubled table stake to ${formatCompactGc(round2(currentTotal * 2))}`)
    } else if (liveBalance > currentTotal) {
      const ratio = liveBalance / currentTotal
      playSound('chip')
      setBets({
        dragon: round2(bets.dragon * ratio),
        tiger: round2(bets.tiger * ratio),
        tie: round2(bets.tie * ratio),
        suitedTie: round2(bets.suitedTie * ratio),
      })
      setMessage(`Scaled table stake to max available bankroll (${formatCompactGc(liveBalance)})`)
    } else {
      playSound('lose')
      setMessage('Insufficient bankroll to double active stake')
    }
  }, [bets])

  const handleRebet = useCallback(() => {
    if (dealingRef.current || !lastBets) return
    const prevTotal = round2(lastBets.dragon + lastBets.tiger + lastBets.tie + lastBets.suitedTie)
    if (prevTotal <= 0) return
    const liveBalance = walletStore.getState().balance
    if (liveBalance < 1) {
      playSound('lose')
      setMessage('Insufficient GC bankroll for Rebet')
      return
    }
    const scale = prevTotal <= liveBalance ? 1 : liveBalance / prevTotal
    const restored: SpotBets = {
      dragon: round2(lastBets.dragon * scale),
      tiger: round2(lastBets.tiger * scale),
      tie: round2(lastBets.tie * scale),
      suitedTie: round2(lastBets.suitedTie * scale),
    }
    playSound('chip')
    setBets(restored)
    setSettledOutcome(null)
    setMessage(`Rebet staged: ${formatCompactGc(round2(restored.dragon + restored.tiger + restored.tie + restored.suitedTie))}`)
  }, [lastBets])

  const executeDeal = useCallback(
    (activeBets: SpotBets) => {
      if (dealingRef.current) return
      const totalStake = round2(
        activeBets.dragon + activeBets.tiger + activeBets.tie + activeBets.suitedTie,
      )
      if (totalStake < 1) {
        playSound('click')
        setMessage('Tap Dragon, Tiger, Tie, or Suited Tie to place a bet')
        return
      }

      if (!placeStake(totalStake, GAME_SLUG)) {
        playSound('lose')
        setMessage('Insufficient GC bankroll for staged chips')
        return
      }

      setLastBets(activeBets)
      setLockedRoundBets(activeBets)
      setBets(EMPTY_BETS)
      clearTimers()
      setDealing(true)
      setSettledOutcome(null)
      setLastPayoutDelta(null)
      setPreviewSide(null)

      let deck = [...shoeRef.current]
      if (deck.length < SHOE_RESHUFFLE_CUT) {
        shoeNumberRef.current += 1
        setShoeNumber(shoeNumberRef.current)
        deck = createEightDeckShoe(shoeNumberRef.current)
      }

      const nextDragon = deck.shift()!
      const nextTiger = deck.shift()!
      shoeRef.current = deck
      setShoe(deck)

      const isRankTie = nextDragon.strength === nextTiger.strength
      const isSuited = isRankTie && nextDragon.suit === nextTiger.suit
      const outcome: DtOutcome = isSuited
        ? 'suitedTie'
        : isRankTie
          ? 'tie'
          : nextDragon.strength > nextTiger.strength
            ? 'dragon'
            : 'tiger'

      // Authentic Dragon Tiger VIP settlement:
      // - DRAGON wins: 2x (1:1); loses half on Tie/Suited Tie (0.5x returned)
      // - TIGER wins: 2x (1:1); loses half on Tie/Suited Tie (0.5x returned)
      // - TIE wins on Tie OR Suited Tie: 12x (11:1)
      // - SUITED TIE wins on exact rank + suit match: 51x (50:1)
      let totalReturn = 0
      if (outcome === 'dragon') {
        totalReturn += activeBets.dragon * mainMult
      } else if (outcome === 'tiger') {
        totalReturn += activeBets.tiger * mainMult
      } else {
        totalReturn += activeBets.dragon * 0.5
        totalReturn += activeBets.tiger * 0.5
        totalReturn += activeBets.tie * tieMult
        if (outcome === 'suitedTie') {
          totalReturn += activeBets.suitedTie * suitedTieMult
        }
      }
      totalReturn = round2(totalReturn)
      const net = round2(totalReturn - totalStake)
      const effectiveMultiplier = totalStake > 0 ? round2(totalReturn / totalStake) : 0
      const halfBack =
        (outcome === 'tie' || outcome === 'suitedTie') &&
        (activeBets.dragon > 0 || activeBets.tiger > 0)

      setDealSeq((prev) => prev + 1)
      setDragonCard(nextDragon)
      setTigerCard(nextTiger)
      setDragonRevealed(false)
      setTigerRevealed(false)
      setDragonPeeling(false)
      setTigerPeeling(false)
      triggerHaptic('spinKick')
      playSound('deal')

      const finalize = () => {
        setDragonPeeling(false)
        setTigerPeeling(false)
        setDragonRevealed(true)
        setTigerRevealed(true)
        setSettledOutcome(outcome)
        setLastPayoutDelta({ totalReturn, net, halfBack })
        setDealing(false)

        if (totalReturn > 0) {
          creditReturn(totalReturn, GAME_SLUG, {
            outcome,
            dragon: `${nextDragon.rank}${SUIT_GLYPH[nextDragon.suit]}`,
            tiger: `${nextTiger.rank}${SUIT_GLYPH[nextTiger.suit]}`,
            multiplier: effectiveMultiplier,
          })
        }

        const wonRound = totalReturn > totalStake
        const nextStreak = wonRound ? winStreakRef.current + 1 : 0
        winStreakRef.current = nextStreak
        const isTieWin = (outcome === 'tie' || outcome === 'suitedTie') && wonRound
        if (isTieWin || (wonRound && (nextStreak >= 5 || effectiveMultiplier >= 5))) {
          setCutIn({
            id: `dt-win-${Date.now()}-${coupSeqRef.current + 1}`,
            title:
              outcome === 'suitedTie'
                ? 'SUITED TIE 50:1!'
                : outcome === 'tie'
                  ? 'TIE 11:1 HIT!'
                  : nextStreak >= 5
                    ? `${nextStreak}× WIN STREAK!`
                    : `${effectiveMultiplier.toFixed(1)}× VICTORY!`,
            subtitle: `Dragon ${nextDragon.rank}${SUIT_GLYPH[nextDragon.suit]} vs Tiger ${nextTiger.rank}${SUIT_GLYPH[nextTiger.suit]} · ${formatCompactGc(totalReturn)}`,
            badge: isTieWin ? 'IMPERIAL TIE HIT' : 'VIP STREAK WIN',
            mascotSrc: '/assets/games/hosts/host-baccarat-win.webp',
            accentHex: '#fde047',
            secondaryHex: '#3b0714',
            durationMs: 1150,
          })
          triggerHaptic('bigWin')
        } else if (wonRound) {
          triggerHaptic('win')
        }

        if (totalReturn > totalStake && effectiveMultiplier >= getBigWinThreshold('dragon-tiger')) {
          const outcomeHeadline =
            outcome === 'suitedTie'
              ? 'SUITED TIE 50:1'
              : outcome === 'tie'
                ? 'TIE 11:1'
                : outcome === 'dragon'
                  ? 'DRAGON VICTORY'
                  : 'TIGER VICTORY'
          setBigWin({
            amount: totalReturn,
            multiplier: effectiveMultiplier,
            hitContext: `${outcomeHeadline} · ${effectiveMultiplier.toFixed(2)}×`,
            hitSubdetail: `Dragon ${nextDragon.rank}${SUIT_GLYPH[nextDragon.suit]} vs Tiger ${nextTiger.rank}${SUIT_GLYPH[nextTiger.suit]}`,
          })
        }

        coupSeqRef.current += 1
        const coupNumber = coupSeqRef.current
        const newCoup: DtCoup = {
          id: `dt-${Date.now()}-${coupNumber}`,
          coupNumber,
          dragon: nextDragon,
          tiger: nextTiger,
          outcome,
          totalStake,
          totalReturn,
          net,
        }
        setCoups((prev) => [...prev, newCoup].slice(-72))
        setSelectedCoup(newCoup)

        const betRes: BetResult = {
          id: newCoup.id,
          game: GAME_SLUG,
          stake: totalStake,
          payout: totalReturn,
          net,
          multiplier: effectiveMultiplier,
          won: totalReturn > totalStake,
          createdAt: Date.now(),
          meta: {
            outcome,
            dragon: `${nextDragon.rank}${SUIT_GLYPH[nextDragon.suit]}`,
            tiger: `${nextTiger.rank}${SUIT_GLYPH[nextTiger.suit]}`,
          },
        }
        setResults((prev) => [betRes, ...prev].slice(0, 12))

        const dragonText = `${nextDragon.rank}${SUIT_GLYPH[nextDragon.suit]}`
        const tigerText = `${nextTiger.rank}${SUIT_GLYPH[nextTiger.suit]}`
        if (outcome === 'suitedTie') {
          setMessage(`SUITED TIE 50:1! ${dragonText} = ${tigerText} · Return ${formatCompactGc(totalReturn)}`)
          playSound(totalReturn > totalStake ? 'bigwin' : 'slotJackpot')
        } else if (outcome === 'tie') {
          setMessage(
            `TIE 11:1 · ${dragonText} = ${tigerText}${halfBack ? ' · Half main stake returned' : ''} · Return ${formatCompactGc(totalReturn)}`,
          )
          playSound(totalReturn > totalStake ? 'bigwin' : totalReturn > 0 ? 'click' : 'lose')
        } else {
          const winnerName = outcome === 'dragon' ? 'DRAGON' : 'TIGER'
          setMessage(
            `${winnerName} WINS (${dragonText} vs ${tigerText}) · ${
              net >= 0 ? `+${formatCompactGc(net)}` : formatCompactGc(net)
            }`,
          )
          playSound(totalReturn > totalStake ? 'win' : 'lose')
        }
      }

      if (isFast || reducedMotion) {
        setMessage('Turbo showdown dealing…')
        const t1 = window.setTimeout(() => {
          setDragonRevealed(true)
          playSound('flip')
        }, 65)
        const t2 = window.setTimeout(() => {
          playSound('flip')
          finalize()
        }, 165)
        timersRef.current = [t1, t2]
      } else if (squeezeMode) {
        setMessage('VIP Squeeze · Peeling Dragon card corner…')
        const t0 = window.setTimeout(() => {
          setDragonPeeling(true)
          playSound('card')
        }, 110)
        const t1 = window.setTimeout(() => {
          setDragonPeeling(false)
          setDragonRevealed(true)
          playSound('flip')
          setMessage(
            `Dragon reveals ${nextDragon.rank}${SUIT_GLYPH[nextDragon.suit]} (${nextDragon.strength}) · Peeling Tiger corner…`,
          )
        }, 660)
        const t2 = window.setTimeout(() => {
          setTigerPeeling(true)
          playSound('card')
          playSound('tick')
        }, 900)
        const t3 = window.setTimeout(() => {
          setTigerPeeling(false)
          setTigerRevealed(true)
          playSound('flip')
        }, 1560)
        const t4 = window.setTimeout(() => {
          finalize()
        }, 1820)
        timersRef.current = [t0, t1, t2, t3, t4]
      } else {
        setMessage('Dragon card peeling…')
        const t1 = window.setTimeout(() => {
          setDragonRevealed(true)
          playSound('flip')
          setMessage(`Dragon reveals ${nextDragon.rank}${SUIT_GLYPH[nextDragon.suit]} (${nextDragon.strength}) · Tiger suspense…`)
        }, 320)
        const t2 = window.setTimeout(() => {
          playSound('tick')
        }, 640)
        const t3 = window.setTimeout(() => {
          setTigerRevealed(true)
          playSound('flip')
        }, 880)
        const t4 = window.setTimeout(() => {
          finalize()
        }, 1150)
        timersRef.current = [t1, t2, t3, t4]
      }
    },
    [
      clearTimers,
      creditReturn,
      isFast,
      mainMult,
      placeStake,
      reducedMotion,
      squeezeMode,
      suitedTieMult,
      tieMult,
    ],
  )

  const handleDeal = useCallback(() => {
    if (dealingRef.current) return
    if (totalStaged >= 1) {
      executeDeal({ ...bets })
      return
    }
    if (lastBets) {
      const prevTotal = round2(lastBets.dragon + lastBets.tiger + lastBets.tie + lastBets.suitedTie)
      const liveBalance = walletStore.getState().balance
      if (prevTotal >= 1 && liveBalance >= 1) {
        const scale = prevTotal <= liveBalance ? 1 : liveBalance / prevTotal
        executeDeal({
          dragon: round2(lastBets.dragon * scale),
          tiger: round2(lastBets.tiger * scale),
          tie: round2(lastBets.tie * scale),
          suitedTie: round2(lastBets.suitedTie * scale),
        })
        return
      }
    }
    playSound('click')
    setMessage('Tap Dragon, Tiger, Tie, or Suited Tie to place a bet')
  }, [bets, executeDeal, lastBets, totalStaged])

  // Universal Spacebar = Deal / Rebet & Deal (zero duplicate events, never scrolls page down)
  useGameSpacebar(() => {
    if (bigWin || dealingRef.current) return
    if (totalStaged >= 1 || lastBets !== null) {
      handleDeal()
    }
  }, true)

  // Display active locked chips during showdown, or newly staged chips between rounds
  const displayedBets = dealing && lockedRoundBets ? lockedRoundBets : bets
  const lastBetsTotal = useMemo(
    () => (lastBets ? round2(lastBets.dragon + lastBets.tiger + lastBets.tie + lastBets.suitedTie) : 0),
    [lastBets],
  )
  const canRebetAndDeal = !dealing && totalStaged < 1 && lastBetsTotal >= 1 && balance >= 1

  // Roadmaps + Live Shoe Stats + Interactive Ghost Preview Cell
  const bigRoadCells = useMemo(() => buildDragonTigerBigRoad(coups, MAX_ROAD_ROWS), [coups])
  const previewGhostCell = useMemo(() => {
    if (!previewSide) return null
    const dummyCard: DtCard = { rank: 'K', suit: 'spades', strength: 13 }
    const synthetic: DtCoup = {
      id: 'preview-ghost',
      coupNumber: coups.length + 1,
      dragon: dummyCard,
      tiger: dummyCard,
      outcome: previewSide,
      totalStake: 0,
      totalReturn: 0,
      net: 0,
    }
    const nextRoad = buildDragonTigerBigRoad([...coups, synthetic], MAX_ROAD_ROWS)
    return nextRoad[nextRoad.length - 1] ?? null
  }, [coups, previewSide])
  const bigRoadCols = useMemo(
    () => Math.max(16, ...bigRoadCells.map((c) => c.col + 2), (previewGhostCell?.col ?? 0) + 2),
    [bigRoadCells, previewGhostCell],
  )
  const bigRoadMap = useMemo(() => {
    const m = new Map<string, DtBigRoadCell>()
    bigRoadCells.forEach((cell) => m.set(`${cell.col}:${cell.row}`, cell))
    return m
  }, [bigRoadCells])

  const dragonPrediction = useMemo(() => computeRoadPrediction(coups, 'dragon'), [coups])
  const tigerPrediction = useMemo(() => computeRoadPrediction(coups, 'tiger'), [coups])

  const stats = useMemo(() => {
    let dragonCount = 0
    let tigerCount = 0
    let tieCount = 0
    let suitedTieCount = 0
    for (const c of coups) {
      if (c.outcome === 'dragon') dragonCount += 1
      else if (c.outcome === 'tiger') tigerCount += 1
      else if (c.outcome === 'suitedTie') {
        tieCount += 1
        suitedTieCount += 1
      } else {
        tieCount += 1
      }
    }
    const total = coups.length
    const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0)

    // Current non-tie streak
    let streakSide: 'dragon' | 'tiger' | null = null
    let streakCount = 0
    for (let i = coups.length - 1; i >= 0; i -= 1) {
      const o = coups[i].outcome
      if (o === 'tie' || o === 'suitedTie') continue
      if (streakSide === null) {
        streakSide = o
        streakCount = 1
      } else if (o === streakSide) {
        streakCount += 1
      } else {
        break
      }
    }

    return {
      dragonCount,
      tigerCount,
      tieCount,
      suitedTieCount,
      dragonPct: pct(dragonCount),
      tigerPct: pct(tigerCount),
      tiePct: pct(tieCount),
      streakSide,
      streakCount,
    }
  }, [coups])

  const { hostMood, hostCallout } = useMemo<{
    hostMood: TableHostMood
    hostCallout: string | null
  }>(() => {
    if (dealing) {
      if (tigerPeeling) {
        return { hostMood: 'tension', hostCallout: 'VIP SQUEEZE · TIGER…' }
      }
      if (dragonPeeling) {
        return { hostMood: 'tension', hostCallout: 'VIP SQUEEZE · DRAGON…' }
      }
      if (dragonRevealed && !tigerRevealed) {
        return { hostMood: 'tension', hostCallout: 'TIGER CARD PEELING…' }
      }
      return { hostMood: 'deal', hostCallout: isFast ? 'TURBO SHOWDOWN!' : 'DEALING DRAGON…' }
    }
    if (settledOutcome === 'suitedTie') {
      return { hostMood: 'bigwin', hostCallout: 'SUITED TIE 50:1!!' }
    }
    if (settledOutcome === 'tie') {
      return {
        hostMood: lastPayoutDelta && lastPayoutDelta.net > 0 ? 'bigwin' : 'tension',
        hostCallout: lastPayoutDelta && lastPayoutDelta.net > 0 ? 'TIE 11:1 HIT!' : 'TIE · HALF RETURNED!',
      }
    }
    if (settledOutcome === 'dragon' || settledOutcome === 'tiger') {
      const sideLabel = settledOutcome === 'dragon' ? 'DRAGON' : 'TIGER'
      if (lastPayoutDelta && lastPayoutDelta.net > 0) {
        return { hostMood: 'win', hostCallout: `${sideLabel} ROARS!` }
      }
      return { hostMood: 'bust', hostCallout: `${sideLabel} TAKES HAND` }
    }
    return { hostMood: 'idle', hostCallout: null }
  }, [
    dealing,
    dragonPeeling,
    dragonRevealed,
    isFast,
    lastPayoutDelta,
    settledOutcome,
    tigerPeeling,
    tigerRevealed,
  ])

  const shoePct = Math.max(0, Math.min(100, Math.round((shoe.length / SHOE_TOTAL_CARDS) * 100)))

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={dealing}
      results={results}
      turboMode={isFast}
    >
      <div className="mx-auto flex w-full max-w-[1380px] min-w-0 flex-col gap-3">
        {/* Imperial Emerald Jade & Crimson Gold VIP Salon Table */}
        <div className="relative w-full min-w-0 overflow-hidden rounded-[26px] border-[2.5px] border-[#d4af37]/80 bg-gradient-to-b from-[#172824] via-[#0b1815] to-[#060e0d] p-2 shadow-[0_24px_60px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(254,240,138,0.4)] sm:p-3">
          <div className="relative flex min-w-0 flex-col gap-4 overflow-hidden rounded-[20px] border border-[#e5c158]/50 bg-[radial-gradient(ellipse_at_50%_18%,#0f4f3c_0%,#082c22_52%,#041410_100%)] p-3 shadow-[inset_0_0_84px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(254,243,199,0.2)] sm:p-5">
            {/* Gilded Imperial Oval Track & Ambient Dragon/Tiger Dual Glow */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-2.5 rounded-[28px] border border-[#e5c158]/22"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -left-24 top-10 h-64 w-64 rounded-full bg-[#e11d48]/14 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-24 top-10 h-64 w-64 rounded-full bg-[#f59e0b]/12 blur-3xl"
            />

            {/* TOP SALON BAR: Live2D VIP Host + Status Pill + Turbo Deal Toggle + 8-Deck Shoe */}
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <Live2DTableHost
                  hostId="baccarat"
                  mood={hostMood}
                  callout={hostCallout}
                  compact
                  className="w-full sm:w-auto sm:max-w-[268px]"
                />
                <span className="max-w-full truncate rounded-full border border-[#e5c158]/40 bg-[#071612]/90 px-3 py-1.5 text-[11px] font-bold text-[#f4ead3] shadow-md sm:text-xs">
                  {message}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={squeezeMode}
                  onClick={() => {
                    playSound('click')
                    setSqueezeMode((prev) => {
                      const next = !prev
                      if (next) setTurboDeal(false)
                      return next
                    })
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-black tracking-wide transition ${
                    squeezeMode
                      ? 'border-[#fb7185] bg-[#e11d48]/22 text-[#ffe4e6] shadow-[0_0_16px_rgba(244,63,94,0.34)]'
                      : 'border-[#e5c158]/35 bg-[#071612]/85 text-[#cbd5e1] hover:text-white'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>Squeeze: {squeezeMode ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  aria-pressed={isFast}
                  onClick={() => {
                    playSound('click')
                    setTurboDeal((prev) => {
                      const next = !prev
                      if (next) setSqueezeMode(false)
                      return next
                    })
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-black tracking-wide transition ${
                    isFast
                      ? 'border-[#fde047] bg-[#fde047]/18 text-[#fef08a] shadow-[0_0_16px_rgba(253,224,71,0.3)]'
                      : 'border-[#e5c158]/35 bg-[#071612]/85 text-[#cbd5e1] hover:text-white'
                  }`}
                >
                  <Zap className={`h-3.5 w-3.5 ${isFast ? 'fill-current' : ''}`} />
                  <span>Turbo Deal: {isFast ? 'ON' : 'OFF'}</span>
                </button>

                <div className="flex items-center gap-2 rounded-xl border border-[#e5c158]/40 bg-[#071612]/90 px-3 py-1.5 text-xs shadow-md">
                  <div className="leading-tight">
                    <span className="block text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#e5c158]">
                      8-Deck Shoe #{shoeNumber}
                    </span>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#10b981] to-[#fde047] transition-all duration-300"
                          style={{ width: `${shoePct}%` }}
                        />
                      </div>
                      <strong className="text-[11px] font-black text-white tabular-nums">
                        {shoe.length}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* CENTER 3D SHOWDOWN ARENA: DRAGON (LEFT) vs TIGER (RIGHT) */}
            <div className="relative z-10 grid min-w-0 grid-cols-1 items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
              {/* DRAGON PEDESTAL */}
              <div
                className={`relative overflow-hidden rounded-2xl border p-3.5 transition-all duration-300 sm:p-4 ${
                  settledOutcome === 'dragon'
                    ? 'border-[#fb7185] bg-gradient-to-b from-[#541024]/85 to-[#22060f]/90 shadow-[0_0_38px_rgba(244,63,94,0.42)]'
                    : settledOutcome === 'tie' || settledOutcome === 'suitedTie'
                      ? 'border-[#f59e0b]/80 bg-[#2b1a09]/70 shadow-[0_0_24px_rgba(245,158,11,0.3)]'
                      : 'border-[#e5c158]/30 bg-[#140a10]/70'
                }`}
              >
                {/* Dragon Winner Crimson Flare */}
                <AnimatePresence>
                  {settledOutcome === 'dragon' && !reducedMotion && (
                    <motion.div
                      key={`dragon-flare-${dealSeq}`}
                      initial={{ opacity: 0, scale: 0.7 }}
                      animate={{ opacity: [0, 0.75, 0.3], scale: [0.85, 1.15, 1] }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.7 }}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(244,63,94,0.38),transparent_68%)]"
                    />
                  )}
                </AnimatePresence>

                <div className="relative z-10 mb-3 flex items-center justify-between border-b border-[#fb7185]/25 pb-2">
                  <div className="flex items-center gap-2">
                    <DragonCrestMedallion className="h-7 w-7" />
                    <div>
                      <span className="block text-xs font-black uppercase tracking-[0.22em] text-[#fda4af]">
                        DRAGON
                      </span>
                      <span className="text-[9.5px] font-semibold text-[#fda4af]/70">
                        Imperial Crimson
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {settledOutcome === 'dragon' && (
                      <span className="rounded-full bg-[#fb7185]/25 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#ffe4e6] ring-1 ring-[#fb7185]/60">
                        WIN
                      </span>
                    )}
                    <strong className="rounded-full border border-[#fb7185]/50 bg-[#2b0914] px-3 py-0.5 text-sm font-black text-[#fda4af] tabular-nums">
                      {dragonCard && dragonRevealed ? dragonCard.strength : '—'}
                    </strong>
                  </div>
                </div>

                <div className="card-3d-stage relative z-10 flex min-h-[154px] items-center justify-center sm:min-h-[178px]">
                  <ObsidianLuxuryCard
                    card={dragonCard}
                    side="dragon"
                    faceUp={dragonRevealed}
                    peeling={dragonPeeling}
                    isWinner={settledOutcome === 'dragon'}
                    isTie={settledOutcome === 'tie'}
                    isSuitedTie={settledOutcome === 'suitedTie'}
                    dealSeq={dealSeq}
                    fast={isFast}
                    reducedMotion={reducedMotion}
                  />
                </div>
              </div>

              {/* CENTER IMPERIAL VS / RESULT MEDALLION */}
              <div className="relative z-20 flex flex-col items-center justify-center gap-2 py-1">
                <motion.div
                  key={`vs-${dealSeq}-${settledOutcome ?? 'idle'}`}
                  animate={
                    dealing && !reducedMotion
                      ? { scale: [1, 1.09, 1], rotate: [0, 3, -3, 0] }
                      : { scale: 1, rotate: 0 }
                  }
                  transition={{ duration: 0.65, repeat: dealing ? Infinity : 0 }}
                  className={`flex h-16 w-16 flex-col items-center justify-center rounded-full border-2 shadow-[0_0_28px_rgba(0,0,0,0.6)] sm:h-20 sm:w-20 ${
                    settledOutcome === 'suitedTie'
                      ? 'border-[#fde047] bg-gradient-to-b from-[#ca8a04] to-[#713f12] text-[#fef9c3] shadow-[0_0_36px_rgba(253,224,71,0.65)]'
                      : settledOutcome === 'tie'
                        ? 'border-[#f59e0b] bg-gradient-to-b from-[#92400e] to-[#451a03] text-[#fde68a]'
                        : settledOutcome === 'dragon'
                          ? 'border-[#fb7185] bg-gradient-to-b from-[#881337] to-[#3b0716] text-[#ffe4e6]'
                          : settledOutcome === 'tiger'
                            ? 'border-[#34d399] bg-gradient-to-b from-[#065f46] to-[#022c22] text-[#d1fae5]'
                            : 'border-[#e5c158]/70 bg-gradient-to-b from-[#17332b] to-[#081713] text-[#fde68a]'
                  }`}
                >
                  <span className="text-[11px] font-black uppercase tracking-[0.18em]">
                    {settledOutcome === 'suitedTie'
                      ? '50:1'
                      : settledOutcome === 'tie'
                        ? 'TIE'
                        : settledOutcome === 'dragon'
                          ? 'DRG'
                          : settledOutcome === 'tiger'
                            ? 'TGR'
                            : 'VS'}
                  </span>
                  <span className="text-[9px] font-extrabold uppercase tracking-wider opacity-80">
                    {settledOutcome === 'suitedTie'
                      ? 'SUITED'
                      : settledOutcome === 'tie'
                        ? '11:1'
                        : dealing
                          ? 'LIVE'
                          : 'VIP'}
                  </span>
                </motion.div>

                <div className="flex h-7 items-center justify-center">
                  <AnimatePresence mode="wait">
                    {lastPayoutDelta && !dealing && (
                      <motion.div
                        key={`payout-${dealSeq}`}
                        initial={{ opacity: 0, y: 6, scale: 0.9 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0 }}
                        className={`whitespace-nowrap rounded-full border px-3 py-0.5 text-center text-[11px] font-black tabular-nums shadow-lg ${
                          lastPayoutDelta.net > 0
                            ? 'border-[#34d399] bg-[#052e20]/95 text-[#6ee7b7]'
                            : lastPayoutDelta.halfBack
                              ? 'border-[#f59e0b] bg-[#361c05]/95 text-[#fde68a]'
                              : 'border-[#fb7185]/60 bg-[#2d0a14]/95 text-[#fda4af]'
                        }`}
                      >
                        {lastPayoutDelta.net > 0
                          ? `+${formatCompactGc(lastPayoutDelta.net)}`
                          : lastPayoutDelta.halfBack
                            ? `½ BACK · ${formatCompactGc(lastPayoutDelta.totalReturn)}`
                            : formatCompactGc(lastPayoutDelta.net)}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* TIGER PEDESTAL */}
              <div
                className={`relative overflow-hidden rounded-2xl border p-3.5 transition-all duration-300 sm:p-4 ${
                  settledOutcome === 'tiger'
                    ? 'border-[#34d399] bg-gradient-to-b from-[#0b4f3a]/85 to-[#042119]/90 shadow-[0_0_38px_rgba(16,185,129,0.42)]'
                    : settledOutcome === 'tie' || settledOutcome === 'suitedTie'
                      ? 'border-[#f59e0b]/80 bg-[#2b1a09]/70 shadow-[0_0_24px_rgba(245,158,11,0.3)]'
                      : 'border-[#e5c158]/30 bg-[#061a15]/75'
                }`}
              >
                {/* Tiger Winner Emerald-Gold Flare */}
                <AnimatePresence>
                  {settledOutcome === 'tiger' && !reducedMotion && (
                    <motion.div
                      key={`tiger-flare-${dealSeq}`}
                      initial={{ opacity: 0, scale: 0.7 }}
                      animate={{ opacity: [0, 0.75, 0.3], scale: [0.85, 1.15, 1] }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.7 }}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(16,185,129,0.38),transparent_68%)]"
                    />
                  )}
                </AnimatePresence>

                <div className="relative z-10 mb-3 flex items-center justify-between border-b border-[#34d399]/25 pb-2">
                  <div className="flex items-center gap-2">
                    <TigerCrestMedallion className="h-7 w-7" />
                    <div>
                      <span className="block text-xs font-black uppercase tracking-[0.22em] text-[#6ee7b7]">
                        TIGER
                      </span>
                      <span className="text-[9.5px] font-semibold text-[#6ee7b7]/70">
                        Imperial Jade
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {settledOutcome === 'tiger' && (
                      <span className="rounded-full bg-[#10b981]/25 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#d1fae5] ring-1 ring-[#34d399]/60">
                        WIN
                      </span>
                    )}
                    <strong className="rounded-full border border-[#34d399]/50 bg-[#05261c] px-3 py-0.5 text-sm font-black text-[#6ee7b7] tabular-nums">
                      {tigerCard && tigerRevealed ? tigerCard.strength : '—'}
                    </strong>
                  </div>
                </div>

                <div className="card-3d-stage relative z-10 flex min-h-[154px] items-center justify-center sm:min-h-[178px]">
                  <ObsidianLuxuryCard
                    card={tigerCard}
                    side="tiger"
                    faceUp={tigerRevealed}
                    peeling={tigerPeeling}
                    isWinner={settledOutcome === 'tiger'}
                    isTie={settledOutcome === 'tie'}
                    isSuitedTie={settledOutcome === 'suitedTie'}
                    dealSeq={dealSeq}
                    fast={isFast}
                    reducedMotion={reducedMotion}
                  />
                </div>
              </div>
            </div>

            {/* MULTI-SPOT VIP BETTING FELT: DRAGON | TIE & SUITED TIE | TIGER */}
            <div className="relative z-10 grid min-w-0 grid-cols-2 gap-2.5 md:grid-cols-[1.15fr_0.95fr_1.15fr]">
              {/* DRAGON SPOT */}
              <div className="relative min-w-0">
                <button
                  type="button"
                  disabled={dealing}
                  onClick={() => addChipToSpot('dragon')}
                  className={`group relative flex h-full min-h-[96px] w-full flex-col items-center justify-center rounded-2xl border-2 px-3 py-3 text-center transition disabled:opacity-60 sm:min-h-[112px] ${
                    settledOutcome === 'dragon'
                      ? 'border-[#fde047] bg-gradient-to-b from-[#7a122e]/95 to-[#3d0817]/95 shadow-[0_0_28px_rgba(251,113,133,0.45)]'
                      : displayedBets.dragon > 0
                        ? 'border-[#fb7185] bg-gradient-to-b from-[#641026]/90 to-[#310713]/95 shadow-[0_0_22px_rgba(244,63,94,0.28)]'
                        : 'border-[#fb7185]/45 bg-[#2a0914]/70 hover:border-[#fb7185] hover:bg-[#3e0b1c]/80'
                  }`}
                >
                  <span className="text-sm font-black uppercase tracking-[0.2em] text-[#ffe4e6] sm:text-base">
                    DRAGON
                  </span>
                  <span className="mt-0.5 text-[11px] font-extrabold text-[#fda4af]">
                    1 : 1 ({mainMult.toFixed(2)}×)
                  </span>
                  <span className="mt-0.5 text-[9.5px] font-semibold text-[#e5c158]/80">
                    ½ stake back on Tie
                  </span>
                  {displayedBets.dragon > 0 && (
                    <motion.div
                      animate={
                        settledOutcome === 'dragon' && !reducedMotion
                          ? { scale: [1, 1.1, 1], boxShadow: ['0 0 0 rgba(253,224,71,0)', '0 0 22px rgba(253,224,71,0.75)', '0 0 10px rgba(253,224,71,0.35)'] }
                          : { scale: 1 }
                      }
                      transition={{ duration: 0.65, repeat: settledOutcome === 'dragon' ? 1 : 0 }}
                      className="mt-2 flex items-center gap-1.5 rounded-full border border-[#fde047]/70 bg-[#1a050b]/92 px-2.5 py-0.5"
                    >
                      <ChipStack value={chipDenominationForAmount(displayedBets.dragon)} count={2} size="sm" animateEntry />
                      <span className="text-xs font-black text-[#fef08a] tabular-nums">
                        {formatCompactGc(displayedBets.dragon)}
                      </span>
                    </motion.div>
                  )}
                </button>
                {bets.dragon > 0 && !dealing && (
                  <button
                    type="button"
                    aria-label="Clear Dragon stake"
                    onClick={() => clearSpot('dragon')}
                    className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-black/65 text-[11px] font-black text-[#fda4af] hover:bg-[#fb7185] hover:text-black"
                  >
                    ×
                  </button>
                )}
              </div>

              {/* CENTER: TIE + SUITED TIE STACK (spans 2 cols on mobile below Dragon/Tiger, middle col on md+) */}
              <div className="order-3 col-span-2 grid min-w-0 grid-cols-2 gap-2 md:order-none md:col-span-1 md:grid-cols-1">
                {/* TIE 11:1 */}
                <div className="relative min-w-0">
                  <button
                    type="button"
                    disabled={dealing}
                    onClick={() => addChipToSpot('tie')}
                    className={`flex h-full min-h-[54px] w-full flex-col items-center justify-center rounded-xl border-2 px-2.5 py-2 text-center transition disabled:opacity-60 ${
                      settledOutcome === 'tie' || settledOutcome === 'suitedTie'
                        ? 'border-[#fde047] bg-gradient-to-b from-[#92400e]/95 to-[#451a03]/95 shadow-[0_0_24px_rgba(245,158,11,0.5)]'
                        : displayedBets.tie > 0
                          ? 'border-[#f59e0b] bg-[#5c2b08]/85 shadow-[0_0_16px_rgba(245,158,11,0.28)]'
                          : 'border-[#f59e0b]/45 bg-[#291506]/70 hover:border-[#f59e0b]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-black uppercase tracking-[0.18em] text-[#fef3c7]">
                        TIE
                      </span>
                      <span className="rounded bg-[#f59e0b]/25 px-1.5 py-0.5 text-[10px] font-black text-[#fde68a]">
                        11 : 1
                      </span>
                    </div>
                    {displayedBets.tie > 0 ? (
                      <span className="mt-1 text-[11px] font-black text-[#fde047] tabular-nums">
                        {formatCompactGc(displayedBets.tie)}
                      </span>
                    ) : (
                      <span className="mt-0.5 text-[9.5px] font-semibold text-[#fde68a]/70">
                        {tieMult.toFixed(0)}× Return
                      </span>
                    )}
                  </button>
                  {bets.tie > 0 && !dealing && (
                    <button
                      type="button"
                      aria-label="Clear Tie stake"
                      onClick={() => clearSpot('tie')}
                      className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-black/65 text-[10px] font-black text-[#fde68a] hover:bg-[#f59e0b] hover:text-black"
                    >
                      ×
                    </button>
                  )}
                </div>

                {/* SUITED TIE 50:1 */}
                <div className="relative min-w-0">
                  <button
                    type="button"
                    disabled={dealing}
                    onClick={() => addChipToSpot('suitedTie')}
                    className={`flex h-full min-h-[54px] w-full flex-col items-center justify-center rounded-xl border-2 px-2.5 py-2 text-center transition disabled:opacity-60 ${
                      settledOutcome === 'suitedTie'
                        ? 'border-[#fef08a] bg-gradient-to-b from-[#ca8a04]/95 to-[#713f12]/95 shadow-[0_0_28px_rgba(253,224,71,0.62)]'
                        : displayedBets.suitedTie > 0
                          ? 'border-[#fde047] bg-[#553c06]/85 shadow-[0_0_18px_rgba(253,224,71,0.3)]'
                          : 'border-[#e5c158]/45 bg-[#231a06]/75 hover:border-[#fde047]'
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      <Crown className="h-3 w-3 text-[#fde047]" />
                      <span className="text-[11px] font-black uppercase tracking-[0.12em] text-[#fef9c3]">
                        SUITED TIE
                      </span>
                      <span className="rounded bg-[#fde047]/25 px-1.5 py-0.5 text-[10px] font-black text-[#fef08a]">
                        50 : 1
                      </span>
                    </div>
                    {displayedBets.suitedTie > 0 ? (
                      <span className="mt-1 text-[11px] font-black text-[#fef08a] tabular-nums">
                        {formatCompactGc(displayedBets.suitedTie)}
                      </span>
                    ) : (
                      <span className="mt-0.5 text-[9.5px] font-semibold text-[#fde68a]/75">
                        Same Rank &amp; Suit · {suitedTieMult.toFixed(0)}×
                      </span>
                    )}
                  </button>
                  {bets.suitedTie > 0 && !dealing && (
                    <button
                      type="button"
                      aria-label="Clear Suited Tie stake"
                      onClick={() => clearSpot('suitedTie')}
                      className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-black/65 text-[10px] font-black text-[#fef08a] hover:bg-[#fde047] hover:text-black"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>

              {/* TIGER SPOT */}
              <div className="relative min-w-0">
                <button
                  type="button"
                  disabled={dealing}
                  onClick={() => addChipToSpot('tiger')}
                  className={`group relative flex h-full min-h-[96px] w-full flex-col items-center justify-center rounded-2xl border-2 px-3 py-3 text-center transition disabled:opacity-60 sm:min-h-[112px] ${
                    settledOutcome === 'tiger'
                      ? 'border-[#fde047] bg-gradient-to-b from-[#0b684b]/95 to-[#053325]/95 shadow-[0_0_28px_rgba(52,211,153,0.45)]'
                      : displayedBets.tiger > 0
                        ? 'border-[#34d399] bg-gradient-to-b from-[#09513b]/90 to-[#04281e]/95 shadow-[0_0_22px_rgba(16,185,129,0.28)]'
                        : 'border-[#34d399]/45 bg-[#06221b]/75 hover:border-[#34d399] hover:bg-[#083227]/85'
                  }`}
                >
                  <span className="text-sm font-black uppercase tracking-[0.2em] text-[#d1fae5] sm:text-base">
                    TIGER
                  </span>
                  <span className="mt-0.5 text-[11px] font-extrabold text-[#6ee7b7]">
                    1 : 1 ({mainMult.toFixed(2)}×)
                  </span>
                  <span className="mt-0.5 text-[9.5px] font-semibold text-[#e5c158]/80">
                    ½ stake back on Tie
                  </span>
                  {displayedBets.tiger > 0 && (
                    <motion.div
                      animate={
                        settledOutcome === 'tiger' && !reducedMotion
                          ? { scale: [1, 1.1, 1], boxShadow: ['0 0 0 rgba(253,224,71,0)', '0 0 22px rgba(253,224,71,0.75)', '0 0 10px rgba(253,224,71,0.35)'] }
                          : { scale: 1 }
                      }
                      transition={{ duration: 0.65, repeat: settledOutcome === 'tiger' ? 1 : 0 }}
                      className="mt-2 flex items-center gap-1.5 rounded-full border border-[#fde047]/70 bg-[#041a13]/92 px-2.5 py-0.5"
                    >
                      <ChipStack value={chipDenominationForAmount(displayedBets.tiger)} count={2} size="sm" animateEntry />
                      <span className="text-xs font-black text-[#fef08a] tabular-nums">
                        {formatCompactGc(displayedBets.tiger)}
                      </span>
                    </motion.div>
                  )}
                </button>
                {bets.tiger > 0 && !dealing && (
                  <button
                    type="button"
                    aria-label="Clear Tiger stake"
                    onClick={() => clearSpot('tiger')}
                    className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-black/65 text-[11px] font-black text-[#6ee7b7] hover:bg-[#34d399] hover:text-black"
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            {/* CHIP RACK + ADAPTIVE HIGH-ROLLER QUICK STAKES + DEAL CONSOLE */}
            <div className="relative z-10 flex flex-col gap-3 rounded-2xl border border-[#e5c158]/35 bg-[#051410]/92 p-3 shadow-inner lg:flex-row lg:items-center lg:justify-between">
              {/* Left: Adaptive Chip Rack */}
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-extrabold uppercase tracking-[0.14em] text-[#e5c158]">
                    VIP Chip Rack · Select &amp; Tap Felt
                  </span>
                  <span className="font-semibold text-[#cbd5e1] tabular-nums">
                    Bankroll:{' '}
                    <strong title={formatCredits(balance)} className="text-white">
                      {formatCompactGc(remainingBankroll)}
                    </strong>
                    {totalStaged > 0 && (
                      <span className="ml-2 text-[#fde047]">
                        Staged: {formatCompactGc(totalStaged)}
                      </span>
                    )}
                  </span>
                </div>

                <div
                  role="group"
                  aria-label="Adaptive high-roller chip stakes"
                  className={`grid w-full gap-1.5 ${
                    quickStakes.length >= 6 ? 'grid-cols-6' : 'grid-cols-4'
                  }`}
                >
                  {quickStakes.map((chip) => {
                    const isSelected = Math.abs(selectedChip - chip.amount) < 0.01
                    const disabled = dealing || chip.amount > balance
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        disabled={disabled}
                        aria-pressed={isSelected}
                        title={`Select ${formatCredits(chip.amount)} chip`}
                        onClick={() => {
                          playSound('chip')
                          setSelectedChip(chip.amount)
                        }}
                        className={`relative flex min-w-0 flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center transition disabled:cursor-not-allowed disabled:opacity-35 ${
                          isSelected
                            ? 'border-[#fde047] bg-gradient-to-b from-[#d4af37]/30 to-[#785912]/40 text-[#fef08a] shadow-[0_0_16px_rgba(253,224,71,0.3)]'
                            : chip.isPct
                              ? 'border-[#10b981]/45 bg-[#0a2b21] text-[#6ee7b7] hover:border-[#34d399]'
                              : 'border-[#e5c158]/30 bg-[#0b1f1a] text-[#e2e8f0] hover:border-[#e5c158]/70 hover:text-white'
                        }`}
                      >
                        <span className="truncate text-xs font-black leading-none tabular-nums">
                          {chip.label}
                        </span>
                        <span className="mt-0.5 truncate text-[9px] font-semibold opacity-75 tabular-nums">
                          {formatCompactGc(chip.amount, false)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Right: Table Action Buttons + Primary DEAL CTA */}
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center lg:shrink-0">
                <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-center">
                  <button
                    type="button"
                    disabled={dealing || totalStaged <= 0}
                    onClick={handleClear}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-xs font-bold text-[#cbd5e1] transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear</span>
                  </button>
                  <button
                    type="button"
                    disabled={dealing || !lastBets}
                    onClick={handleRebet}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#e5c158]/35 bg-[#e5c158]/10 px-3 py-2.5 text-xs font-bold text-[#fde68a] transition hover:bg-[#e5c158]/20 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Rebet</span>
                  </button>
                  <button
                    type="button"
                    disabled={dealing || totalStaged <= 0 || balance <= totalStaged}
                    onClick={handleDouble}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#34d399]/40 bg-[#10b981]/12 px-3 py-2.5 text-xs font-black text-[#6ee7b7] transition hover:bg-[#10b981]/22 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <span>2× Double</span>
                  </button>
                </div>

                <motion.button
                  type="button"
                  disabled={dealing || (totalStaged < 1 && !canRebetAndDeal)}
                  whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                  onClick={handleDeal}
                  className="flex min-w-[176px] items-center justify-center gap-2 rounded-xl border border-[#fde68a]/80 bg-gradient-to-b from-[#f5d061] via-[#d99f26] to-[#a16c10] px-5 py-3 text-sm font-black uppercase tracking-wider text-[#1a1002] shadow-[0_8px_28px_rgba(217,159,38,0.42)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Flame className="h-4 w-4 fill-current" />
                  <span>
                    {dealing
                      ? 'Dealing…'
                      : totalStaged >= 1
                        ? `Deal · ${formatCompactGc(totalStaged)}`
                        : canRebetAndDeal
                          ? `Rebet & Deal · ${formatCompactGc(Math.min(balance, lastBetsTotal))}`
                          : 'Tap Felt to Bet'}
                  </span>
                  <kbd className="hidden sm:inline-flex items-center rounded border border-[#1a1002]/25 bg-[#1a1002]/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-[#1a1002]/85">
                    Space
                  </kbd>
                </motion.button>
              </div>
            </div>

            {/* AUTHENTIC ASIAN VIP ROADMAPS PANEL: Bead Plate + Big Road + Shoe Stats + Road Prediction */}
            <div className="relative z-10 space-y-3 rounded-2xl border border-[#e5c158]/35 bg-[#04110e]/92 p-3 shadow-inner sm:p-4">
              {/* Top Stats & Road Prediction ("Ask the Road") Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 font-extrabold text-[#fda4af] tabular-nums">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#e11d48]" />
                    Dragon {stats.dragonCount} ({stats.dragonPct}%)
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-extrabold text-[#6ee7b7] tabular-nums">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#10b981]" />
                    Tiger {stats.tigerCount} ({stats.tigerPct}%)
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-extrabold text-[#fde68a] tabular-nums">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#f59e0b]" />
                    Tie {stats.tieCount} ({stats.tiePct}%)
                    {stats.suitedTieCount > 0 && (
                      <span className="rounded bg-[#fde047]/20 px-1 text-[10px] text-[#fef08a]">
                        ★{stats.suitedTieCount} Suited
                      </span>
                    )}
                  </span>
                  {stats.streakSide && stats.streakCount >= 2 && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                        stats.streakSide === 'dragon'
                          ? 'bg-[#e11d48]/20 text-[#fda4af] ring-1 ring-[#fb7185]/45'
                          : 'bg-[#10b981]/20 text-[#6ee7b7] ring-1 ring-[#34d399]/45'
                      }`}
                    >
                      <Sparkles className="h-2.5 w-2.5" />
                      {stats.streakSide === 'dragon' ? 'Dragon' : 'Tiger'} {stats.streakCount}× Run
                    </span>
                  )}
                </div>

                {/* Road Prediction Next-Hand Indicators */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#e5c158]">
                    Road Prediction:
                  </span>
                  <button
                    type="button"
                    aria-pressed={previewSide === 'dragon'}
                    onClick={() => {
                      playSound('click')
                      setPreviewSide((prev) => (prev === 'dragon' ? null : 'dragon'))
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] font-black transition ${
                      previewSide === 'dragon'
                        ? 'border-[#fb7185] bg-[#e11d48]/25 text-white'
                        : 'border-[#fb7185]/35 bg-[#200810] text-[#fda4af] hover:border-[#fb7185]'
                    }`}
                  >
                    <span>D?</span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        title="Big Eye Prediction"
                        className={`h-2 w-2 rounded-full border-[1.5px] ${
                          dragonPrediction.bigEye === 'red'
                            ? 'border-[#ef4444]'
                            : dragonPrediction.bigEye === 'blue'
                              ? 'border-[#38bdf8]'
                              : 'border-white/25'
                        }`}
                      />
                      <span
                        title="Small Road Prediction"
                        className={`h-2 w-2 rounded-full ${
                          dragonPrediction.small === 'red'
                            ? 'bg-[#ef4444]'
                            : dragonPrediction.small === 'blue'
                              ? 'bg-[#38bdf8]'
                              : 'bg-white/20'
                        }`}
                      />
                      <span
                        title="Cockroach Road Prediction"
                        className={`h-2 w-0.5 rotate-45 ${
                          dragonPrediction.cockroach === 'red'
                            ? 'bg-[#ef4444]'
                            : dragonPrediction.cockroach === 'blue'
                              ? 'bg-[#38bdf8]'
                              : 'bg-white/20'
                        }`}
                      />
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={previewSide === 'tiger'}
                    onClick={() => {
                      playSound('click')
                      setPreviewSide((prev) => (prev === 'tiger' ? null : 'tiger'))
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] font-black transition ${
                      previewSide === 'tiger'
                        ? 'border-[#34d399] bg-[#10b981]/25 text-white'
                        : 'border-[#34d399]/35 bg-[#062119] text-[#6ee7b7] hover:border-[#34d399]'
                    }`}
                  >
                    <span>T?</span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        title="Big Eye Prediction"
                        className={`h-2 w-2 rounded-full border-[1.5px] ${
                          tigerPrediction.bigEye === 'red'
                            ? 'border-[#ef4444]'
                            : tigerPrediction.bigEye === 'blue'
                              ? 'border-[#38bdf8]'
                              : 'border-white/25'
                        }`}
                      />
                      <span
                        title="Small Road Prediction"
                        className={`h-2 w-2 rounded-full ${
                          tigerPrediction.small === 'red'
                            ? 'bg-[#ef4444]'
                            : tigerPrediction.small === 'blue'
                              ? 'bg-[#38bdf8]'
                              : 'bg-white/20'
                        }`}
                      />
                      <span
                        title="Cockroach Road Prediction"
                        className={`h-2 w-0.5 rotate-45 ${
                          tigerPrediction.cockroach === 'red'
                            ? 'bg-[#ef4444]'
                            : tigerPrediction.cockroach === 'blue'
                              ? 'bg-[#38bdf8]'
                              : 'bg-white/20'
                        }`}
                      />
                    </span>
                  </button>
                </div>
              </div>

              {/* Tri-color Distribution Progress Bar */}
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                {coups.length > 0 ? (
                  <>
                    <div
                      className="h-full bg-[#e11d48] transition-all duration-300"
                      style={{ width: `${stats.dragonPct}%` }}
                    />
                    <div
                      className="h-full bg-[#f59e0b] transition-all duration-300"
                      style={{ width: `${stats.tiePct}%` }}
                    />
                    <div
                      className="h-full bg-[#10b981] transition-all duration-300"
                      style={{ width: `${stats.tigerPct}%` }}
                    />
                  </>
                ) : (
                  <div className="h-full w-full bg-gradient-to-r from-[#e11d48]/30 via-[#f59e0b]/25 to-[#10b981]/30" />
                )}
              </div>

              {/* Bead Plate & Big Road Side-by-Side */}
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                {/* Bead Plate */}
                <div className="min-w-0 rounded-xl border border-[#e5c158]/25 bg-[#081c17] p-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#e5c158]">
                      Bead Plate
                    </p>
                    <span className="text-[9.5px] font-semibold text-[#94a3b8]">
                      D Crimson · T Jade · Tie Amber
                    </span>
                  </div>
                  <div className="w-full min-w-0 overflow-x-auto pb-1">
                    <div className="grid w-max grid-flow-col grid-rows-6 gap-1">
                      {Array.from({ length: 48 }, (_, idx) => {
                        const coup = coups[idx]
                        if (!coup) {
                          return (
                            <div
                              key={idx}
                              className="h-5 w-5 rounded border border-[#e5c158]/15 bg-[#0d2821]/65"
                            />
                          )
                        }
                        const badgeStyle =
                          coup.outcome === 'dragon'
                            ? 'bg-[#dc2647] text-white border border-[#fda4af]/40'
                            : coup.outcome === 'tiger'
                              ? 'bg-[#10b981] text-[#042318] border border-[#fde047]/65'
                              : coup.outcome === 'suitedTie'
                                ? 'bg-[#fde047] text-[#1f1302] border border-white'
                                : 'bg-[#f59e0b] text-[#1f1302] border border-[#fef08a]/50'
                        const letter =
                          coup.outcome === 'dragon'
                            ? 'D'
                            : coup.outcome === 'tiger'
                              ? 'T'
                              : coup.outcome === 'suitedTie'
                                ? '★'
                                : '='
                        return (
                          <button
                            key={coup.id}
                            type="button"
                            onClick={() => setSelectedCoup(coup)}
                            title={`Hand #${coup.coupNumber}: ${coup.dragon.rank}${SUIT_GLYPH[coup.dragon.suit]} vs ${coup.tiger.rank}${SUIT_GLYPH[coup.tiger.suit]} (${coup.outcome})`}
                            className={`relative grid h-5 w-5 place-items-center rounded-full text-[9px] font-black transition hover:scale-110 ${badgeStyle} ${
                              selectedCoup?.id === coup.id ? 'ring-2 ring-[#fde047]' : ''
                            }`}
                          >
                            {letter}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>

                {/* Big Road */}
                <div className="min-w-0 rounded-xl border border-[#e5c158]/25 bg-[#081c17] p-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#e5c158]">
                      Big Road
                    </p>
                    <span className="text-[9.5px] font-semibold text-[#94a3b8]">
                      Green Slash = Tie · ★ = Suited
                    </span>
                  </div>
                  <div className="w-full min-w-0 overflow-x-auto pb-1">
                    <div
                      className="grid w-max grid-rows-6 gap-1"
                      style={{ gridTemplateColumns: `repeat(${bigRoadCols}, 20px)` }}
                    >
                      {Array.from({ length: MAX_ROAD_ROWS }, (_, row) =>
                        Array.from({ length: bigRoadCols }, (__, col) => {
                          const cell = bigRoadMap.get(`${col}:${row}`)
                          const isPreviewCell =
                            !cell &&
                            previewGhostCell &&
                            previewGhostCell.col === col &&
                            previewGhostCell.row === row
                          if (isPreviewCell && previewSide) {
                            return (
                              <div
                                key={`${col}:${row}`}
                                title={`Predicted next ${previewSide.toUpperCase()} placement`}
                                className={`grid h-5 w-5 animate-pulse place-items-center rounded-full border-2 border-dashed bg-[#061410] ${
                                  previewSide === 'dragon'
                                    ? 'border-[#fb7185] shadow-[0_0_8px_rgba(251,113,133,0.6)]'
                                    : 'border-[#34d399] shadow-[0_0_8px_rgba(52,211,153,0.6)]'
                                }`}
                              />
                            )
                          }
                          if (!cell) {
                            return (
                              <div
                                key={`${col}:${row}`}
                                className="h-5 w-5 rounded border border-[#e5c158]/15 bg-[#0d2821]/65"
                              />
                            )
                          }
                          const ringClass =
                            cell.winner === 'dragon'
                              ? 'border-[#fb7185] text-[#fda4af]'
                              : 'border-[#f5cf6b] text-[#6ee7b7]'
                          return (
                            <button
                              key={`${col}:${row}`}
                              type="button"
                              onClick={() => setSelectedCoup(cell.coup)}
                              title={`Hand #${cell.coup.coupNumber}: ${cell.winner.toUpperCase()}${cell.ties > 0 ? ` (+${cell.ties} Tie)` : ''}`}
                              className={`relative grid h-5 w-5 place-items-center rounded-full border-[2px] bg-[#061410] text-[8px] font-black transition hover:scale-110 ${ringClass} ${
                                selectedCoup?.id === cell.coup.id ? 'ring-2 ring-[#fde047]' : ''
                              }`}
                            >
                              {cell.ties > 0 && (
                                <>
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute h-[2px] w-4 -rotate-45 bg-[#10b981]"
                                  />
                                  <span className="relative z-10 text-[8px] font-black text-[#6ee7b7]">
                                    {cell.hasSuitedTie ? '★' : cell.ties}
                                  </span>
                                </>
                              )}
                            </button>
                          )
                        }),
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer: Selected Hand Inspector & Honest Odds Mode Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] text-[#cbd5e1]">
                <div className="flex flex-wrap items-center gap-2">
                  {selectedCoup ? (
                    <span className="rounded-md border border-[#e5c158]/25 bg-[#0a221c] px-2.5 py-1 font-semibold text-[#f4ead3] tabular-nums">
                      Hand #{selectedCoup.coupNumber}: Dragon {selectedCoup.dragon.rank}
                      {SUIT_GLYPH[selectedCoup.dragon.suit]} ({selectedCoup.dragon.strength}) vs Tiger{' '}
                      {selectedCoup.tiger.rank}
                      {SUIT_GLYPH[selectedCoup.tiger.suit]} ({selectedCoup.tiger.strength}) ·{' '}
                      <strong className="uppercase text-[#fde68a]">
                        {selectedCoup.outcome === 'suitedTie' ? 'Suited Tie' : selectedCoup.outcome}
                      </strong>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-[#94a3b8]">
                      <Shield className="h-3.5 w-3.5 text-[#10b981]" />
                      Authentic 8-Deck Shoe (Ace Low = 1, King High = 13) · VIP Table
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1.5 font-bold tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
                  <span style={{ color: oddsCfg.accentHex }}>
                    {effectiveRtpPct.toFixed(2)}% RTP · {oddsCfg.shortLabel}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Dragon | Tie | Tiger + Deal CTA */}
      <div
        data-mobile-thumb-bar="dragon-tiger-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              {
                id: 'dragon' as const,
                label: 'Dragon',
                amt: displayedBets.dragon,
                cls: 'border-[#fb7185]/70 bg-[#641026]/90 text-[#ffe4e6]',
              },
              {
                id: 'tie' as const,
                label: 'Tie 11×',
                amt: displayedBets.tie,
                cls: 'border-[#f59e0b]/70 bg-[#5c2b08]/90 text-[#fef3c7]',
              },
              {
                id: 'tiger' as const,
                label: 'Tiger',
                amt: displayedBets.tiger,
                cls: 'border-[#34d399]/70 bg-[#09513b]/90 text-[#d1fae5]',
              },
            ] as const
          ).map((spot) => (
            <button
              key={spot.id}
              type="button"
              disabled={dealing}
              onClick={() => addChipToSpot(spot.id)}
              className={`flex min-h-[40px] flex-col items-center justify-center rounded-xl border px-1.5 py-1 text-center transition active:scale-[0.97] disabled:opacity-45 ${spot.cls} ${
                spot.amt > 0 ? 'ring-1 ring-[#fde047]' : ''
              }`}
            >
              <span className="text-[11px] font-black leading-tight">{spot.label}</span>
              <span className="text-[9px] font-bold text-[#fde047] tabular-nums">
                {spot.amt > 0 ? formatCompactGc(spot.amt) : `+${formatCompactGc(selectedChip, false)}`}
              </span>
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={dealing || (totalStaged < 1 && !canRebetAndDeal)}
          onClick={handleDeal}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Flame className="h-4 w-4 shrink-0 fill-current" />
          <span className="truncate">
            {dealing
              ? 'Dealing…'
              : totalStaged >= 1
                ? `Deal · ${formatCompactGc(totalStaged)}`
                : canRebetAndDeal
                  ? `Rebet & Deal · ${formatCompactGc(Math.min(balance, lastBetsTotal))}`
                  : 'Tap Dragon, Tie, or Tiger'}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="dragon-tiger"
        gameTitle="Dragon Tiger VIP"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default DragonTigerGame
