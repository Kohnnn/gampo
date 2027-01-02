import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Brain,
  ChevronsUp,
  Crown,
  Hand,
  Layers,
  PlusCircle,
  Shield,
  Sparkles,
  Split,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { formatCredits, round2 } from '../../core/format'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  type OddsMode,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { getBlackjackHint, type BlackjackStrategyAction } from '../../core/blackjackStrategy'
import type { BetResult } from '../../core/types'
import { PlayingCard } from '../../engines/table/CardDeckView'
import { ChipStack, chipBreakdown } from '../../engines/table/ChipStack'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-blackjack') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export type BlackjackSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export interface BlackjackCard {
  rank: string
  suit: BlackjackSuit
  value: number
}

export interface BlackjackHandEval {
  total: number
  soft: boolean
  isBlackjack: boolean
  isBust: boolean
  label: string
}

export interface SideBetEvalResult {
  kind: 'perfectPairs' | 'poker213'
  tier: string
  oddsLabel: string
  odds: number
  totalMultiplier: number
}

export interface SideBetWinPop {
  id: string
  seatNumber: number
  kind: 'perfectPairs' | 'poker213'
  tier: string
  oddsLabel: string
  stake: number
  payout: number
  profit: number
}

export interface BlackjackPlayerHand {
  id: string
  seatNumber?: number
  isSplit?: boolean
  cards: BlackjackCard[]
  stake: number
  doubled: boolean
  stood: boolean
  busted: boolean
  outcome?: 'blackjack' | 'win' | 'push' | 'lose'
  payout?: number
  sideBetHits?: SideBetWinPop[]
}

const SUITS: BlackjackSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const HAND_COUNT_OPTIONS = [1, 2, 3] as const
const SIDE_BET_CHIPS = [0, 5, 10, 25, 50] as const

const POKER_RANK_ORDER: Record<string, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
}

function isRedSuit(suit: BlackjackSuit): boolean {
  return suit === 'hearts' || suit === 'diamonds'
}

/**
 * Evaluates VIP Perfect Pairs side bet on a hand's initial 2 cards:
 *  - Perfect Pair (same rank & same suit): 25:1
 *  - Colored Pair (same rank & same color): 12:1
 *  - Mixed Pair (same rank, different color): 6:1
 */
export function evaluatePerfectPairs(cards: readonly BlackjackCard[]): SideBetEvalResult | null {
  if (cards.length < 2) return null
  const [c1, c2] = cards
  if (c1.rank !== c2.rank) return null
  if (c1.suit === c2.suit) {
    return { kind: 'perfectPairs', tier: 'Perfect Pair', oddsLabel: '25:1', odds: 25, totalMultiplier: 26 }
  }
  if (isRedSuit(c1.suit) === isRedSuit(c2.suit)) {
    return { kind: 'perfectPairs', tier: 'Colored Pair', oddsLabel: '12:1', odds: 12, totalMultiplier: 13 }
  }
  return { kind: 'perfectPairs', tier: 'Mixed Pair', oddsLabel: '6:1', odds: 6, totalMultiplier: 7 }
}

/**
 * Evaluates VIP 21+3 Poker side bet on a hand's initial 2 cards + dealer upcard:
 *  - Suited Trips: 100:1
 *  - Straight Flush: 40:1
 *  - Three of a Kind: 30:1
 *  - Straight: 10:1
 *  - Flush: 5:1
 */
export function evaluate21Plus3(
  playerCards: readonly BlackjackCard[],
  dealerUp: BlackjackCard | undefined,
): SideBetEvalResult | null {
  if (playerCards.length < 2 || !dealerUp) return null
  const trio = [playerCards[0], playerCards[1], dealerUp]
  const allSameRank = trio[0].rank === trio[1].rank && trio[1].rank === trio[2].rank
  const allSameSuit = trio[0].suit === trio[1].suit && trio[1].suit === trio[2].suit

  const vals = trio.map((c) => POKER_RANK_ORDER[c.rank] ?? 0).sort((a, b) => a - b)
  const isNormalStraight = vals[1] === vals[0] + 1 && vals[2] === vals[1] + 1
  const isAceLowStraight = vals[0] === 2 && vals[1] === 3 && vals[2] === 14
  const isStraight = isNormalStraight || isAceLowStraight

  if (allSameRank && allSameSuit) {
    return { kind: 'poker213', tier: 'Suited Trips', oddsLabel: '100:1', odds: 100, totalMultiplier: 101 }
  }
  if (isStraight && allSameSuit) {
    return { kind: 'poker213', tier: 'Straight Flush', oddsLabel: '40:1', odds: 40, totalMultiplier: 41 }
  }
  if (allSameRank) {
    return { kind: 'poker213', tier: 'Three of a Kind', oddsLabel: '30:1', odds: 30, totalMultiplier: 31 }
  }
  if (isStraight) {
    return { kind: 'poker213', tier: 'Straight', oddsLabel: '10:1', odds: 10, totalMultiplier: 11 }
  }
  if (allSameSuit) {
    return { kind: 'poker213', tier: 'Flush', oddsLabel: '5:1', odds: 5, totalMultiplier: 6 }
  }
  return null
}

function createShoe(): BlackjackCard[] {
  return shuffle(
    'blackjack:shoe',
    Array.from({ length: 6 }, (_, deck) =>
      SUITS.flatMap((suit) =>
        RANKS.map((rank) => ({
          rank,
          suit,
          value: rank === 'A' ? 11 : ['K', 'Q', 'J'].includes(rank) ? 10 : Number(rank),
          deck,
        })),
      ),
    ).flat(),
  ).map(({ deck: _deck, ...card }) => card)
}

export function evaluateBlackjackHand(hand: readonly BlackjackCard[], allowNatural = true): BlackjackHandEval {
  let sum = hand.reduce((acc, card) => acc + card.value, 0)
  let softAces = hand.filter((card) => card.rank === 'A').length
  while (sum > 21 && softAces > 0) {
    sum -= 10
    softAces -= 1
  }
  const soft = softAces > 0 && sum <= 21
  const isBust = sum > 21
  const isBlackjack = allowNatural && hand.length === 2 && sum === 21
  let label = String(sum)
  if (isBlackjack) label = 'Blackjack 21'
  else if (isBust) label = `Bust ${sum}`
  else if (soft && sum < 21) label = `Soft ${sum}`
  return { total: sum, soft, isBlackjack, isBust, label }
}

export function settleBlackjackHand(
  hand: Pick<BlackjackPlayerHand, 'cards' | 'stake'>,
  dealerCards: readonly BlackjackCard[],
  isSplit: boolean,
  oddsMode: OddsMode = 'strict',
): { outcome: 'blackjack' | 'win' | 'push' | 'lose'; payout: number } {
  const playerEval = evaluateBlackjackHand(hand.cards, !isSplit)
  const dealerEval = evaluateBlackjackHand(dealerCards, true)

  if (playerEval.isBust) return { outcome: 'lose', payout: 0 }
  if (playerEval.isBlackjack && !dealerEval.isBlackjack) {
    const bjMult = oddsMode === 'strict' ? 2.5 : oddsPayoutMultiplier(2.5, 0.985, oddsMode)
    return { outcome: 'blackjack', payout: round2(hand.stake * bjMult) }
  }
  if (dealerEval.isBlackjack && !playerEval.isBlackjack) {
    return { outcome: 'lose', payout: 0 }
  }
  if (playerEval.isBlackjack && dealerEval.isBlackjack) {
    return { outcome: 'push', payout: hand.stake }
  }
  if (dealerEval.isBust || playerEval.total > dealerEval.total) {
    const winMult = oddsMode === 'strict' ? 2 : oddsPayoutMultiplier(2, 0.985, oddsMode)
    return { outcome: 'win', payout: round2(hand.stake * winMult) }
  }
  if (playerEval.total === dealerEval.total) {
    return { outcome: 'push', payout: hand.stake }
  }
  return { outcome: 'lose', payout: 0 }
}

function IdleCardSlots({ label, compact }: { label: string; compact?: boolean }) {
  return (
    <div
      className={`flex items-center justify-center ${
        compact ? 'h-[124px] sm:h-[136px]' : 'h-[136px] sm:h-[148px]'
      }`}
      aria-label={label}
    >
      <div className="flex items-center">
        {[0, 1].map((slot) => (
          <div
            key={slot}
            className={`rounded-[12px] border border-dashed border-[#e4c472]/40 bg-[#062218]/55 shadow-inner ${
              compact
                ? 'h-[120px] w-[84px] sm:h-[132px] sm:w-[92px]'
                : 'h-[132px] w-[92px] sm:h-[144px] sm:w-[100px]'
            } ${slot > 0 ? '-ml-4' : ''}`}
          />
        ))}
      </div>
    </div>
  )
}

function GlowingShoeCorner({ remaining }: { remaining: number }) {
  const fillPct = Math.max(8, Math.min(100, Math.round((remaining / 312) * 100)))
  return (
    <div
      aria-label={`6-deck shoe: ${remaining} cards remaining`}
      className="flex items-center gap-2.5 rounded-xl border border-[#d6b25e]/45 bg-gradient-to-br from-[#09281d]/95 to-[#051811]/95 px-3 py-1.5 shadow-[0_0_24px_rgba(214,178,94,0.18),inset_0_1px_0_rgba(255,236,179,0.22)] backdrop-blur-sm"
    >
      <div className="relative h-8 w-8 shrink-0">
        {[0, 1, 2].map((layer) => (
          <span
            key={layer}
            className="absolute block h-8 w-6 rounded-[4px] border border-[#e3c26f]/80 bg-gradient-to-br from-[#133b32] to-[#081d18] shadow-md"
            style={{ left: layer * 2.5, top: -layer }}
          />
        ))}
        <span className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#f5cf6b] shadow-[0_0_8px_#f5cf6b]" />
      </div>
      <div className="text-left leading-tight">
        <span className="block text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#dfc070]">
          6-Deck Shoe
        </span>
        <div className="mt-0.5 flex items-center gap-1.5">
          <span className="text-xs font-black text-white tabular-nums">{remaining}</span>
          <span className="h-1.5 w-10 overflow-hidden rounded-full bg-black/50">
            <span
              className="block h-full rounded-full bg-gradient-to-r from-[#d6b25e] to-[#f8df96]"
              style={{ width: `${fillPct}%` }}
            />
          </span>
        </div>
      </div>
    </div>
  )
}

function drawQuadraticCurvedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  letterSpacing: number,
) {
  const samples = 240
  const lut: Array<{ t: number; s: number; x: number; y: number; angle: number }> = []
  let accum = 0
  let prevX = p0.x
  let prevY = p0.y

  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples
    const omt = 1 - t
    const x = omt * omt * p0.x + 2 * omt * t * p1.x + t * t * p2.x
    const y = omt * omt * p0.y + 2 * omt * t * p1.y + t * t * p2.y
    const dx = 2 * omt * (p1.x - p0.x) + 2 * t * (p2.x - p1.x)
    const dy = 2 * omt * (p1.y - p0.y) + 2 * t * (p2.y - p1.y)
    if (i > 0) {
      accum += Math.hypot(x - prevX, y - prevY)
    }
    lut.push({ t, s: accum, x, y, angle: Math.atan2(dy, dx) })
    prevX = x
    prevY = y
  }

  const totalArcLen = accum
  const chars = Array.from(text)
  const widths = chars.map((ch) => ctx.measureText(ch).width)
  const totalTextWidth =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * letterSpacing

  const sampleAtArcLen = (targetS: number) => {
    const clamped = Math.max(0, Math.min(totalArcLen, targetS))
    let lo = 0
    let hi = lut.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (lut[mid].s < clamped) lo = mid + 1
      else hi = mid
    }
    return lut[lo]
  }

  let cursor = (totalArcLen - totalTextWidth) * 0.5
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]
    const cw = widths[i]
    const midS = cursor + cw * 0.5
    const pt = sampleAtArcLen(midS)
    ctx.save()
    ctx.translate(pt.x, pt.y)
    ctx.rotate(pt.angle)
    ctx.fillText(ch, 0, 0)
    ctx.restore()
    cursor += cw + letterSpacing
  }
}

function EmeraldFeltRibbonArc() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(200, rect.width || 560)
      const cssH = (cssW * 92) / 560
      const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2.5)

      const targetW = Math.round(cssW * dpr)
      const targetH = Math.round(cssH * dpr)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      const scale = cssW / 560
      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cssW, cssH)
      ctx.scale(scale, scale)

      // Arched Macau dark-emerald velvet plaque
      const plaqueGrad = ctx.createLinearGradient(0, 10, 0, 90)
      plaqueGrad.addColorStop(0, 'rgba(6, 39, 27, 0.62)')
      plaqueGrad.addColorStop(0.55, 'rgba(5, 31, 22, 0.48)')
      plaqueGrad.addColorStop(1, 'rgba(3, 21, 15, 0.54)')

      const goldRimGrad = ctx.createLinearGradient(16, 10, 544, 10)
      goldRimGrad.addColorStop(0, 'rgba(214, 178, 94, 0.22)')
      goldRimGrad.addColorStop(0.22, 'rgba(245, 212, 126, 0.55)')
      goldRimGrad.addColorStop(0.5, 'rgba(255, 232, 163, 0.72)')
      goldRimGrad.addColorStop(0.78, 'rgba(245, 212, 126, 0.55)')
      goldRimGrad.addColorStop(1, 'rgba(214, 178, 94, 0.22)')

      ctx.beginPath()
      ctx.moveTo(16, 10)
      ctx.quadraticCurveTo(280, 74, 544, 10)
      ctx.lineTo(532, 37)
      ctx.quadraticCurveTo(280, 98, 28, 37)
      ctx.closePath()
      ctx.fillStyle = plaqueGrad
      ctx.fill()
      ctx.strokeStyle = goldRimGrad
      ctx.lineWidth = 1.35
      ctx.stroke()

      // Subtle inner gold filigree hairline
      ctx.beginPath()
      ctx.moveTo(25, 15)
      ctx.quadraticCurveTo(280, 78, 535, 15)
      ctx.strokeStyle = 'rgba(255, 232, 163, 0.14)'
      ctx.lineWidth = 0.85
      ctx.stroke()

      // Metallic-gold arched primary typography
      const goldTextGrad = ctx.createLinearGradient(70, 20, 490, 62)
      goldTextGrad.addColorStop(0, 'rgba(222, 190, 108, 0.86)')
      goldTextGrad.addColorStop(0.5, 'rgba(255, 236, 174, 0.96)')
      goldTextGrad.addColorStop(1, 'rgba(222, 190, 108, 0.86)')

      ctx.save()
      ctx.font = '800 10px Inter, system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = goldTextGrad
      ctx.shadowColor = 'rgba(2, 14, 10, 0.82)'
      ctx.shadowBlur = 3
      ctx.shadowOffsetY = 1
      drawQuadraticCurvedText(
        ctx,
        'BLACKJACK PAYS 3 TO 2 · DEALER STANDS ON ALL 17s · VIP TABLE',
        { x: 24, y: 20 },
        { x: 280, y: 82 },
        { x: 536, y: 20 },
        2.1,
      )
      ctx.restore()

      // Secondary jade-silver-gold arched typography
      ctx.save()
      ctx.font = '700 8.8px Inter, system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = 'rgba(181, 214, 196, 0.78)'
      ctx.shadowColor = 'rgba(2, 14, 10, 0.75)'
      ctx.shadowBlur = 2.5
      ctx.shadowOffsetY = 1
      drawQuadraticCurvedText(
        ctx,
        'PERFECT PAIRS 25:1 · 21+3 POKER 100:1 · INSURANCE 2:1',
        { x: 88, y: 47 },
        { x: 280, y: 94 },
        { x: 472, y: 47 },
        2.0,
      )
      ctx.restore()

      ctx.restore()
    }

    draw()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw()) : null
    ro?.observe(canvas)
    return () => {
      ro?.disconnect()
    }
  }, [])

  return (
    <div className="pointer-events-none mx-auto flex w-full max-w-[560px] select-none flex-col items-center justify-center py-0.5">
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="block aspect-[560/92] w-full"
      />
    </div>
  )
}

function HandPillBadge({
  text,
  tone,
}: {
  text: string
  tone: 'neutral' | 'win' | 'bj' | 'lose' | 'push'
}) {
  const styles: Record<typeof tone, string> = {
    neutral: 'border-[#d6b25e]/45 bg-[#08241a] text-[#f3efe3]',
    win: 'border-[#10d978] bg-[#10d978] text-[#052014] shadow-[0_0_16px_rgba(16,217,120,0.42)]',
    bj: 'border-[#fde07a] bg-gradient-to-r from-[#f5cf6b] via-[#ffe699] to-[#e0aa3e] text-[#1f1604] shadow-[0_0_22px_rgba(245,207,107,0.62)]',
    lose: 'border-[#ef4466] bg-[#ef4466] text-white shadow-[0_0_16px_rgba(239,68,102,0.42)]',
    push: 'border-[#3b82f6] bg-[#1d4ed8] text-white',
  }
  return (
    <motion.span
      key={`${text}-${tone}`}
      initial={{ scale: 0.85, opacity: 0.7 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.16 }}
      className={`inline-flex min-w-[46px] items-center justify-center rounded-full border px-3 py-1 text-xs font-black tracking-wide tabular-nums shadow-md ${styles[tone]}`}
    >
      {text}
    </motion.span>
  )
}

function BettingCircleChips({
  stake,
  active,
  sidePP,
  side213,
}: {
  stake: number
  active: boolean
  sidePP: number
  side213: number
}) {
  const breakdown = useMemo(() => (stake > 0 ? chipBreakdown(stake, 4) : []), [stake])
  return (
    <div className="flex items-center justify-center gap-2">
      {sidePP > 0 && (
        <span
          title={`Perfect Pairs side bet: ${formatCredits(sidePP)}`}
          className="inline-flex h-8 items-center rounded-full border border-fuchsia-400/55 bg-fuchsia-950/75 px-2 text-[9.5px] font-black text-fuchsia-200 tabular-nums shadow-inner"
        >
          PP {sidePP}
        </span>
      )}
      <div
        className={`relative flex h-12 min-w-[78px] items-center justify-center rounded-full border-2 border-dashed px-3 transition ${
          active
            ? 'border-[#f5cf6b] bg-[#082d20]/80 shadow-[0_0_22px_rgba(245,207,107,0.32)]'
            : 'border-[#d6b25e]/45 bg-[#062218]/60'
        }`}
      >
        {stake <= 0 ? (
          <span className="text-[9px] font-extrabold uppercase tracking-[0.2em] text-[#d6b25e]/60">
            Bet Spot
          </span>
        ) : (
          <div className="flex items-end gap-1">
            {breakdown.map((entry, i) => (
              <ChipStack
                key={`${entry.value}-${i}`}
                value={entry.value}
                count={entry.count}
                size="sm"
                animateEntry
              />
            ))}
          </div>
        )}
      </div>
      {side213 > 0 && (
        <span
          title={`21+3 Poker side bet: ${formatCredits(side213)}`}
          className="inline-flex h-8 items-center rounded-full border border-cyan-400/55 bg-cyan-950/75 px-2 text-[9.5px] font-black text-cyan-200 tabular-nums shadow-inner"
        >
          21+3 {side213}
        </span>
      )}
    </div>
  )
}

const ACTION_BADGE_STYLES: Record<BlackjackStrategyAction, string> = {
  HIT: 'border-[#10d978]/75 bg-[#10d978]/22 text-[#6ee7b7]',
  STAND: 'border-[#ef4466]/75 bg-[#ef4466]/22 text-[#fda4af]',
  DOUBLE: 'border-[#f5cf6b]/85 bg-[#f5cf6b]/22 text-[#fde68a]',
  SPLIT: 'border-[#38bdf8]/80 bg-[#38bdf8]/22 text-[#7dd3fc]',
}

export function BlackjackGame() {
  const [shoeCards, setShoeCards] = useState<BlackjackCard[]>(() => createShoe())
  const [handCount, setHandCount] = useState<(typeof HAND_COUNT_OPTIONS)[number]>(1)
  const [perfectPairsStake, setPerfectPairsStake] = useState<(typeof SIDE_BET_CHIPS)[number]>(0)
  const [poker213Stake, setPoker213Stake] = useState<(typeof SIDE_BET_CHIPS)[number]>(0)
  const [hands, setHands] = useState<BlackjackPlayerHand[]>([])
  const [activeHandIndex, setActiveHandIndex] = useState(0)
  const [dealer, setDealer] = useState<BlackjackCard[]>([])
  const [round, setRound] = useState(false)
  const [insurancePrompt, setInsurancePrompt] = useState(false)
  const [insuranceStake, setInsuranceStake] = useState(0)
  const [coachEnabled, setCoachEnabled] = useState(true)
  const [sideBetPopWins, setSideBetPopWins] = useState<SideBetWinPop[]>([])
  const [bjCelebrationKey, setBjCelebrationKey] = useState(0)
  const [dealPulse, setDealPulse] = useState(false)
  const [message, setMessage] = useState('Place your bet to deal')
  const [results, setResults] = useState<BetResult[]>([])
  const [dockStake, setDockStake] = useState<number>(10)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const bjTimerRef = useRef<number | null>(null)
  const dealPulseTimerRef = useRef<number | null>(null)
  const sidePopTimerRef = useRef<number | null>(null)

  const triggerDealPulse = useCallback(() => {
    setDealPulse(true)
    if (dealPulseTimerRef.current !== null) window.clearTimeout(dealPulseTimerRef.current)
    dealPulseTimerRef.current = window.setTimeout(() => {
      dealPulseTimerRef.current = null
      setDealPulse(false)
    }, 680)
  }, [])

  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(98.5, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  useEffect(() => () => {
    if (bjTimerRef.current !== null) window.clearTimeout(bjTimerRef.current)
    if (dealPulseTimerRef.current !== null) window.clearTimeout(dealPulseTimerRef.current)
    if (sidePopTimerRef.current !== null) window.clearTimeout(sidePopTimerRef.current)
  }, [])

  const findNextActionableHandIndex = (list: readonly BlackjackPlayerHand[], startFrom: number): number => {
    for (let i = startFrom; i < list.length; i += 1) {
      if (!list[i].stood && !list[i].busted) return i
    }
    return -1
  }

  const settleAllHands = useCallback(
    (
      finalHands: BlackjackPlayerHand[],
      currentDealer: BlackjackCard[],
      currentDeck: BlackjackCard[],
      insStake: number,
      insuranceWon: boolean,
    ) => {
      const deck = [...currentDeck]
      const house = [...currentDealer]
      const anyLiveHand = finalHands.some((h) => !evaluateBlackjackHand(h.cards, !h.isSplit).isBust)

      if (anyLiveHand) {
        while (evaluateBlackjackHand(house, true).total < 17) {
          const drawn = deck.shift()
          if (!drawn) break
          house.push(drawn)
        }
      }

      let totalPayout = 0
      const settledHands = finalHands.map((h) => {
        const res = settleBlackjackHand(h, house, Boolean(h.isSplit), oddsMode)
        totalPayout = round2(totalPayout + res.payout)
        return { ...h, stood: true, outcome: res.outcome, payout: res.payout }
      })

      const insurancePayout = insuranceWon ? round2(insStake * 3) : 0
      if (totalPayout > 0) {
        creditReturn(totalPayout, 'blackjack', {
          hands: settledHands.length,
          dealerTotal: evaluateBlackjackHand(house, true).total,
          multiHand: settledHands.length > 1,
        })
      }

      const totalWager = round2(settledHands.reduce((sum, h) => sum + h.stake, 0) + insStake)
      const combinedPayout = round2(totalPayout + insurancePayout)
      const dealerEval = evaluateBlackjackHand(house, true)

      const result: BetResult = {
        id: `bj-${Date.now()}`,
        game: 'blackjack',
        stake: totalWager,
        payout: combinedPayout,
        net: round2(combinedPayout - totalWager),
        multiplier: totalWager > 0 ? round2(combinedPayout / totalWager) : 0,
        won: combinedPayout > totalWager,
        createdAt: Date.now(),
        meta: {
          dealerTotal: dealerEval.total,
          hands: settledHands.map((h) => ({
            total: evaluateBlackjackHand(h.cards, !h.isSplit).total,
            outcome: h.outcome,
          })),
          multiHand: settledHands.length,
        },
      }

      setShoeCards(deck)
      setDealer(house)
      setHands(settledHands)
      setRound(false)
      setInsurancePrompt(false)
      setResults((old) => [result, ...old].slice(0, 10))

      const hasBJ = settledHands.some((h) => h.outcome === 'blackjack')
      if (result.multiplier >= getBigWinThreshold('blackjack') && combinedPayout > totalWager) {
        setBigWin({ amount: combinedPayout, multiplier: result.multiplier })
      }
      if (hasBJ) {
        setBjCelebrationKey((k) => k + 1)
        setMessage(`Blackjack 3:2 · Returned ${formatCredits(combinedPayout)}`)
        setCutIn({
          id: `bj-natural-${Date.now()}`,
          title: 'NATURAL BLACKJACK!',
          subtitle: `3:2 Payout · ${formatCredits(combinedPayout)}`,
          badge: '21 · BLACKJACK',
          mascotSrc: '/assets/games/hosts/host-blackjack-win.webp',
          accentHex: '#f5cf6b',
          secondaryHex: '#0a3d2a',
          durationMs: 1150,
        })
        triggerHaptic('bigWin')
        playSound('bigwin')
      } else if (combinedPayout > totalWager) {
        setMessage(`Table Win · Returned ${formatCredits(combinedPayout)}`)
        triggerHaptic('win')
        playSound('win')
      } else if (combinedPayout === totalWager && totalWager > 0) {
        setMessage('Push · Bet returned')
        playSound('click')
      } else {
        setMessage(`Dealer wins with ${dealerEval.label}`)
        playSound('lose')
      }
    },
    [creditReturn, oddsMode],
  )

  const deal = (amount: number) => {
    if (round) return
    const safeStake = round2(Math.max(1, amount))
    const totalMainStake = round2(safeStake * handCount)
    const perHandSide = round2(perfectPairsStake + poker213Stake)
    const totalSideStake = round2(perHandSide * handCount)
    const totalRequired = round2(totalMainStake + totalSideStake)
    const liveBalance = useWalletStore.getState().balance

    if (totalRequired > liveBalance) {
      playSound('lose', { volumeScale: 0.35 })
      setMessage(`Need ${formatCredits(totalRequired)} for ${handCount}H VIP deal`)
      return
    }
    if (!placeStake(totalMainStake, 'blackjack')) return
    if (totalSideStake > 0 && !placeStake(totalSideStake, 'blackjack')) {
      creditReturn(totalMainStake, 'blackjack', { refund: true })
      return
    }

    const deck = shoeCards.length < 48 ? createShoe() : [...shoeCards]

    // Authentic casino round-robin deal order across 1-3 seats
    const firstCards: BlackjackCard[] = []
    for (let i = 0; i < handCount; i += 1) {
      firstCards.push(deck.shift()!)
    }
    const dealerUp = deck.shift()!
    const secondCards: BlackjackCard[] = []
    for (let i = 0; i < handCount; i += 1) {
      secondCards.push(deck.shift()!)
    }
    const dealerHole = deck.shift()!
    const dealerCards = [dealerUp, dealerHole]

    const dealTs = Date.now()
    const allSideWins: SideBetWinPop[] = []
    let totalSidePayout = 0
    let maxSideOdds = 0

    const initialHands: BlackjackPlayerHand[] = Array.from({ length: handCount }, (_, idx) => {
      const seatCards = [firstCards[idx], secondCards[idx]]
      const seatHits: SideBetWinPop[] = []

      if (perfectPairsStake > 0) {
        const ppEval = evaluatePerfectPairs(seatCards)
        if (ppEval) {
          const mult =
            oddsMode === 'strict'
              ? ppEval.totalMultiplier
              : oddsPayoutMultiplier(ppEval.totalMultiplier, 0.96, oddsMode)
          const payout = round2(perfectPairsStake * mult)
          const profit = round2(payout - perfectPairsStake)
          totalSidePayout = round2(totalSidePayout + payout)
          maxSideOdds = Math.max(maxSideOdds, ppEval.odds)
          const hit: SideBetWinPop = {
            id: `pp-${dealTs}-${idx}`,
            seatNumber: idx + 1,
            kind: 'perfectPairs',
            tier: ppEval.tier,
            oddsLabel: ppEval.oddsLabel,
            stake: perfectPairsStake,
            payout,
            profit,
          }
          seatHits.push(hit)
          allSideWins.push(hit)
        }
      }

      if (poker213Stake > 0) {
        const p213Eval = evaluate21Plus3(seatCards, dealerUp)
        if (p213Eval) {
          const mult =
            oddsMode === 'strict'
              ? p213Eval.totalMultiplier
              : oddsPayoutMultiplier(p213Eval.totalMultiplier, 0.96, oddsMode)
          const payout = round2(poker213Stake * mult)
          const profit = round2(payout - poker213Stake)
          totalSidePayout = round2(totalSidePayout + payout)
          maxSideOdds = Math.max(maxSideOdds, p213Eval.odds)
          const hit: SideBetWinPop = {
            id: `p213-${dealTs}-${idx}`,
            seatNumber: idx + 1,
            kind: 'poker213',
            tier: p213Eval.tier,
            oddsLabel: p213Eval.oddsLabel,
            stake: poker213Stake,
            payout,
            profit,
          }
          seatHits.push(hit)
          allSideWins.push(hit)
        }
      }

      const evalHand = evaluateBlackjackHand(seatCards, true)
      return {
        id: `hand-${idx}-${dealTs}`,
        seatNumber: idx + 1,
        isSplit: false,
        cards: seatCards,
        stake: safeStake,
        doubled: false,
        stood: evalHand.isBlackjack,
        busted: false,
        sideBetHits: seatHits,
      }
    })

    // Immediately settle and celebrate winning VIP Side Bets!
    if (sidePopTimerRef.current !== null) {
      window.clearTimeout(sidePopTimerRef.current)
      sidePopTimerRef.current = null
    }
    if (allSideWins.length > 0 && totalSidePayout > 0) {
      creditReturn(totalSidePayout, 'blackjack', {
        sideBet: true,
        hits: allSideWins.map((h) => `${h.tier} ${h.oddsLabel}`),
      })
      setSideBetPopWins(allSideWins)
      if (maxSideOdds >= 25) {
        playSound('bigwin')
        playSound('slotCoinShower', { volumeScale: 0.85 })
        setBigWin({
          amount: totalSidePayout,
          multiplier: round2(totalSidePayout / Math.max(1, totalSideStake)),
        })
      } else {
        playSound('slotCoinShower', { volumeScale: 0.72 })
        playSound('win')
      }
      sidePopTimerRef.current = window.setTimeout(() => {
        setSideBetPopWins([])
        sidePopTimerRef.current = null
      }, turboMode ? 2200 : 4800)
    } else {
      setSideBetPopWins([])
    }

    const firstActionable = findNextActionableHandIndex(initialHands, 0)
    setShoeCards(deck)
    setHands(initialHands)
    setActiveHandIndex(firstActionable >= 0 ? firstActionable : 0)
    setDealer(dealerCards)
    setInsuranceStake(0)
    setRound(true)
    triggerDealPulse()
    triggerHaptic('spinKick')
    playSound('deal')

    const dealerShowsAce = dealerUp.rank === 'A'
    if (dealerShowsAce) {
      setInsurancePrompt(true)
      setMessage('Dealer shows Ace — Insurance offered (2:1)')
      return
    }

    setInsurancePrompt(false)
    if (firstActionable < 0) {
      if (bjTimerRef.current !== null) window.clearTimeout(bjTimerRef.current)
      bjTimerRef.current = window.setTimeout(() => {
        settleAllHands(initialHands, dealerCards, deck, 0, false)
      }, turboMode ? 80 : 420)
      setMessage(handCount > 1 ? 'Natural Blackjacks across the table!' : 'Natural Blackjack!')
    } else {
      setMessage(
        handCount > 1
          ? `Playing Hand ${firstActionable + 1} of ${initialHands.length} — Hit, Stand, Split, or Double`
          : 'Choose Hit, Stand, Split, or Double',
      )
    }
  }

  const handleInsuranceDecision = (take: boolean) => {
    if (!round || !insurancePrompt || hands.length === 0) return
    const totalTableStake = round2(hands.reduce((sum, h) => sum + h.stake, 0))
    const insCost = round2(totalTableStake / 2)
    let paidIns = 0

    if (take) {
      if (!placeStake(insCost, 'blackjack')) return
      paidIns = insCost
      setInsuranceStake(insCost)
      playSound('chip')
    } else {
      playSound('click')
    }

    setInsurancePrompt(false)
    const dealerBJ = evaluateBlackjackHand(dealer, true).isBlackjack

    if (dealerBJ) {
      if (take) {
        creditReturn(round2(paidIns * 3), 'blackjack', { insurance: true })
      }
      settleAllHands(hands, dealer, shoeCards, paidIns, take)
      return
    }

    const firstActionable = findNextActionableHandIndex(hands, 0)
    if (firstActionable < 0) {
      settleAllHands(hands, dealer, shoeCards, paidIns, false)
      return
    }

    setActiveHandIndex(firstActionable)
    setMessage(
      take
        ? `No dealer Blackjack — playing Hand ${firstActionable + 1}`
        : `Insurance declined — Hand ${firstActionable + 1} to act`,
    )
  }

  const advanceOrSettle = (nextHands: BlackjackPlayerHand[], nextDeck: BlackjackCard[], handIdx: number) => {
    const nextActionable = findNextActionableHandIndex(nextHands, handIdx + 1)
    if (nextActionable >= 0) {
      setShoeCards(nextDeck)
      setHands(nextHands)
      setActiveHandIndex(nextActionable)
      setMessage(`Playing Hand ${nextActionable + 1} of ${nextHands.length}`)
      return
    }
    settleAllHands(nextHands, dealer, nextDeck, insuranceStake, false)
  }

  const hit = () => {
    if (!round || insurancePrompt) return
    const active = hands[activeHandIndex]
    if (!active || active.stood || active.busted) return
    const deck = [...shoeCards]
    const drawn = deck.shift()
    if (!drawn) return

    const updatedCards = [...active.cards, drawn]
    const evalRes = evaluateBlackjackHand(updatedCards, !active.isSplit)
    const updatedHand: BlackjackPlayerHand = {
      ...active,
      cards: updatedCards,
      busted: evalRes.isBust,
      stood: evalRes.total >= 21,
    }
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? updatedHand : h))
    triggerDealPulse()
    triggerHaptic('tap')
    playSound(evalRes.isBust ? 'lose' : 'flip')

    if (evalRes.total >= 21) {
      advanceOrSettle(nextHands, deck, activeHandIndex)
    } else {
      setShoeCards(deck)
      setHands(nextHands)
      setMessage(`${evalRes.label} — Hit or Stand`)
    }
  }

  const stand = () => {
    if (!round || insurancePrompt) return
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? { ...h, stood: true } : h))
    triggerHaptic('tap')
    playSound('click')
    advanceOrSettle(nextHands, shoeCards, activeHandIndex)
  }

  const doubleDown = () => {
    if (!round || insurancePrompt) return
    const active = hands[activeHandIndex]
    if (!active || active.cards.length !== 2 || !placeStake(active.stake, 'blackjack')) return

    const deck = [...shoeCards]
    const drawn = deck.shift()
    if (!drawn) return
    const updatedCards = [...active.cards, drawn]
    const evalRes = evaluateBlackjackHand(updatedCards, false)

    const updatedHand: BlackjackPlayerHand = {
      ...active,
      cards: updatedCards,
      stake: round2(active.stake * 2),
      doubled: true,
      stood: true,
      busted: evalRes.isBust,
    }
    const nextHands = hands.map((h, i) => (i === activeHandIndex ? updatedHand : h))
    triggerDealPulse()
    triggerHaptic('allIn')
    playSound('chip')
    advanceOrSettle(nextHands, deck, activeHandIndex)
  }

  const splitPair = () => {
    if (!round || insurancePrompt || hands.length >= 4) return
    const active = hands[activeHandIndex]
    if (!active || active.cards.length !== 2) return
    if (active.cards[0].rank !== active.cards[1].rank && active.cards[0].value !== active.cards[1].value) return
    if (!placeStake(active.stake, 'blackjack')) return

    const deck = [...shoeCards]
    const cardA = deck.shift()!
    const cardB = deck.shift()!
    const splitTs = Date.now()

    const handA: BlackjackPlayerHand = {
      id: `${active.id}-a-${splitTs}`,
      seatNumber: active.seatNumber,
      isSplit: true,
      cards: [active.cards[0], cardA],
      stake: active.stake,
      doubled: false,
      stood: false,
      busted: false,
      sideBetHits: active.sideBetHits,
    }
    const handB: BlackjackPlayerHand = {
      id: `${active.id}-b-${splitTs}`,
      seatNumber: active.seatNumber,
      isSplit: true,
      cards: [active.cards[1], cardB],
      stake: active.stake,
      doubled: false,
      stood: false,
      busted: false,
    }

    const nextHands = [
      ...hands.slice(0, activeHandIndex),
      handA,
      handB,
      ...hands.slice(activeHandIndex + 1),
    ]
    setShoeCards(deck)
    setHands(nextHands)
    setMessage(`Pair split — play Hand ${activeHandIndex + 1}, then Hand ${activeHandIndex + 2}`)
    triggerDealPulse()
    triggerHaptic('tap')
    playSound('deal')
  }

  const activeHand = hands[activeHandIndex]
  const canAct = Boolean(round && !insurancePrompt && activeHand && !activeHand.stood && !activeHand.busted)
  const canDouble = Boolean(canAct && activeHand && activeHand.cards.length === 2 && balance >= activeHand.stake)
  const canSplit = Boolean(
    canAct &&
      hands.length < 4 &&
      activeHand &&
      activeHand.cards.length === 2 &&
      (activeHand.cards[0].rank === activeHand.cards[1].rank || activeHand.cards[0].value === activeHand.cards[1].value) &&
      balance >= activeHand.stake,
  )
  const dealerEval = dealer.length ? evaluateBlackjackHand(dealer, true) : null
  const insuranceCost = hands.length > 0 ? round2(hands.reduce((s, h) => s + h.stake, 0) / 2) : 0
  const hasNaturalBlackjackBanner = !round && hands.some((h) => h.outcome === 'blackjack')

  const strategyHint = useMemo(() => {
    if (!coachEnabled || !canAct || !activeHand || activeHand.cards.length === 0 || !dealer[0]) {
      return null
    }
    return getBlackjackHint({
      playerRanks: activeHand.cards.map((c) => c.rank),
      dealerUpRank: dealer[0].rank,
      canDouble,
      canSplit,
      rule: 'S17',
    })
  }, [activeHand, canAct, canDouble, canSplit, coachEnabled, dealer])

  const { hostMood, hostCallout } = useMemo<{
    hostMood: TableHostMood
    hostCallout: string | null
  }>(() => {
    if (sideBetPopWins.length > 0 && round) {
      const top = sideBetPopWins[0]
      return {
        hostMood: 'bigwin',
        hostCallout: `${top.tier.toUpperCase()} ${top.oddsLabel}!`,
      }
    }
    if (!round && hands.length > 0) {
      if (hands.some((h) => h.outcome === 'blackjack')) {
        return { hostMood: 'bigwin', hostCallout: 'BLACKJACK 3:2!' }
      }
      if (hands.some((h) => h.outcome === 'win')) {
        return {
          hostMood: 'win',
          hostCallout: dealerEval?.isBust ? 'DEALER BUST · WIN!' : 'CLEAN TABLE WIN!',
        }
      }
      if (hands.every((h) => h.outcome === 'lose')) {
        return {
          hostMood: 'bust',
          hostCallout: hands.every((h) => h.busted) ? 'BUSTED · NEXT SHOE' : 'DEALER TAKES IT',
        }
      }
      if (hands.some((h) => h.outcome === 'push')) {
        return { hostMood: 'idle', hostCallout: 'PUSH · STAKE BACK' }
      }
    }
    if (insurancePrompt) {
      return {
        hostMood: 'tension',
        hostCallout: coachEnabled ? 'GTO: DECLINE INS' : 'ACE UP · INSURANCE?',
      }
    }
    if (round) {
      const tip = strategyHint
        ? `GTO: ${strategyHint.action} (${strategyHint.total} vs ${dealer[0]?.rank ?? '?'})`
        : dealPulse
          ? 'CARDS OUT!'
          : hands.length > 1
            ? `HAND ${activeHandIndex + 1} OF ${hands.length}`
            : 'YOUR MOVE!'
      return {
        hostMood: dealPulse ? 'deal' : 'tension',
        hostCallout: tip,
      }
    }
    return { hostMood: 'idle', hostCallout: null }
  }, [
    activeHandIndex,
    coachEnabled,
    dealPulse,
    dealer,
    dealerEval?.isBust,
    hands,
    insurancePrompt,
    round,
    sideBetPopWins,
    strategyHint,
  ])

  const previewStakePerHand = readDockStake(10)
  const previewTotalDealCost = round2((previewStakePerHand + perfectPairsStake + poker213Stake) * handCount)

  // Tactile VIP BetDock: Multi-Hand Selector + VIP Side Bets + 2x2 Action Grid
  const dock = (
    <div className="space-y-2.5">
      {/* Multi-Hand Seat Selector (1H | 2H | 3H) */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-extrabold text-[var(--text-secondary)]">
            <Layers className="h-3.5 w-3.5 text-[#f5cf6b]" />
            <span>VIP Seats</span>
          </span>
          <span className="text-[10px] font-bold text-[#dfc070] tabular-nums">
            {handCount === 1 ? 'Single Hand' : `${handCount} Simultaneous Hands`}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1" role="group" aria-label="Blackjack hand count selector">
          {HAND_COUNT_OPTIONS.map((count) => (
            <button
              key={count}
              type="button"
              disabled={round}
              aria-pressed={handCount === count}
              onClick={() => {
                playSound('click')
                setHandCount(count)
              }}
              className={`rounded-lg border py-1.5 text-xs font-black transition ${
                handCount === count
                  ? 'border-[#f5cf6b]/80 bg-[#f5cf6b]/18 text-[#fde68a] shadow-[0_0_12px_rgba(245,207,107,0.22)]'
                  : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {count}H
            </button>
          ))}
        </div>
      </div>

      {/* Optional VIP Side Bets (Perfect Pairs up to 25:1 + 21+3 Poker up to 100:1) */}
      <div className="rounded-xl border border-[#d6b25e]/30 bg-[var(--bg-canvas)]/75 p-2.5 space-y-2">
        <div className="flex items-center justify-between text-[10.5px]">
          <span className="inline-flex items-center gap-1 font-extrabold uppercase tracking-wider text-[#f5cf6b]">
            <Crown className="h-3.5 w-3.5" />
            <span>VIP Side Bets</span>
          </span>
          <span className="font-bold text-[var(--text-muted)] tabular-nums">Per Hand</span>
        </div>

        {/* Perfect Pairs (up to 25:1) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="font-bold text-fuchsia-200">Perfect Pairs</span>
            <span className="font-extrabold text-fuchsia-300/90">Up to 25:1</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {SIDE_BET_CHIPS.map((chip) => (
              <button
                key={`pp-${chip}`}
                type="button"
                disabled={round}
                onClick={() => {
                  playSound('chip', { volumeScale: 0.45 })
                  setPerfectPairsStake(chip)
                }}
                className={`rounded-md border py-1 text-[10px] font-black tabular-nums transition ${
                  perfectPairsStake === chip
                    ? 'border-fuchsia-400/80 bg-fuchsia-500/25 text-fuchsia-100'
                    : 'border-white/10 bg-[var(--bg-input)] text-slate-400 hover:text-white'
                } disabled:cursor-not-allowed disabled:opacity-45`}
              >
                {chip === 0 ? 'OFF' : chip}
              </button>
            ))}
          </div>
        </div>

        {/* 21+3 Poker (up to 100:1) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="font-bold text-cyan-200">21+3 Poker</span>
            <span className="font-extrabold text-cyan-300/90">Up to 100:1</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {SIDE_BET_CHIPS.map((chip) => (
              <button
                key={`p213-${chip}`}
                type="button"
                disabled={round}
                onClick={() => {
                  playSound('chip', { volumeScale: 0.45 })
                  setPoker213Stake(chip)
                }}
                className={`rounded-md border py-1 text-[10px] font-black tabular-nums transition ${
                  poker213Stake === chip
                    ? 'border-cyan-400/80 bg-cyan-500/25 text-cyan-100'
                    : 'border-white/10 bg-[var(--bg-input)] text-slate-400 hover:text-white'
                } disabled:cursor-not-allowed disabled:opacity-45`}
              >
                {chip === 0 ? 'OFF' : chip}
              </button>
            ))}
          </div>
        </div>

        {(handCount > 1 || perfectPairsStake > 0 || poker213Stake > 0) && (
          <div className="flex items-center justify-between border-t border-white/10 pt-1.5 text-[10px] font-bold">
            <span className="text-[var(--text-muted)]">Total Deal Stake</span>
            <span
              className={`tabular-nums ${
                previewTotalDealCost > balance ? 'text-rose-400' : 'text-[#f5cf6b]'
              }`}
            >
              {formatCredits(previewTotalDealCost)}
            </span>
          </div>
        )}
      </div>

      {/* 2×2 Tactile Action Button Grid with Live GTO Coach Highlight */}
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Blackjack hand actions">
        <button
          type="button"
          onClick={hit}
          disabled={!canAct}
          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 ${
            strategyHint?.action === 'HIT'
              ? 'border-[#10d978] bg-[#10d978]/15 ring-1 ring-[#10d978]/60'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <span>Hit</span>
          <PlusCircle className="h-4 w-4 text-[var(--accent-primary)]" />
        </button>

        <button
          type="button"
          onClick={stand}
          disabled={!canAct}
          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 ${
            strategyHint?.action === 'STAND'
              ? 'border-[#ef4466] bg-[#ef4466]/15 ring-1 ring-[#ef4466]/60'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-danger)]/50 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <span>Stand</span>
          <Hand className="h-4 w-4 text-[var(--accent-danger)]" />
        </button>

        <button
          type="button"
          onClick={splitPair}
          disabled={!canSplit}
          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 ${
            strategyHint?.action === 'SPLIT'
              ? 'border-[#38bdf8] bg-[#38bdf8]/15 ring-1 ring-[#38bdf8]/60'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-secondary)]/55 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <span>Split</span>
          <Split className="h-4 w-4 text-[var(--accent-secondary)]" />
        </button>

        <button
          type="button"
          onClick={doubleDown}
          disabled={!canDouble}
          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] shadow-sm transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 ${
            strategyHint?.action === 'DOUBLE'
              ? 'border-[#f5cf6b] bg-[#f5cf6b]/18 ring-1 ring-[#f5cf6b]/65'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-gold)]/55 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <span>Double</span>
          <ChevronsUp className="h-4 w-4 text-[var(--accent-gold)]" />
        </button>
      </div>

      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
          {oddsCfg.shortLabel} Odds
        </span>
        <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
          {effectiveRtpPct.toFixed(1)}% RTP
        </span>
      </div>
    </div>
  )

  const dealerBadgeText = !dealer.length
    ? '0'
    : round
      ? String(dealer[0]?.value ?? 0)
      : dealerEval?.isBlackjack
        ? 'BJ'
        : dealerEval?.isBust
          ? `BUST ${dealerEval.total}`
          : String(dealerEval?.total ?? 0)

  const dealerBadgeTone: 'neutral' | 'win' | 'bj' | 'lose' | 'push' = !dealer.length || round
    ? 'neutral'
    : dealerEval?.isBust
      ? 'win'
      : dealerEval?.isBlackjack
        ? 'bj'
        : 'neutral'

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (!round) {
      deal(readDockStake(10))
    }
  }, Boolean(bigWin) || !round)

  const displayedHands: BlackjackPlayerHand[] = hands.length
    ? hands
    : Array.from({ length: handCount }, (_, idx) => ({
        id: `idle-${idx}`,
        seatNumber: idx + 1,
        isSplit: false,
        cards: [],
        stake: 0,
        doubled: false,
        stood: false,
        busted: false,
      }))

  const isMultiSeatLayout = displayedHands.length > 1
  const useCompactCardSize = displayedHands.length >= 3
  const playerCardSize = useCompactCardSize ? 'md' : 'lg'

  return (
    <GameWorkspace
      game="blackjack"
      onPlay={deal}
      results={results}
      betDockChildren={dock}
      activeRound={round}
      supportsAuto={false}
      expectedMultiplier={2}
      turboMode={turboMode}
      stake={dockStake}
      onStakeChange={setDockStake}
    >
      {/* Luxury Emerald-Velvet Oval Casino Table with Brushed Antique Brass Rail */}
      <div className="relative w-full rounded-[28px] border-[3px] border-[#b78f44]/75 bg-gradient-to-b from-[#2f1a10] via-[#1c0f09] to-[#120a06] p-2.5 shadow-[0_24px_60px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,232,163,0.4)] sm:p-3.5">
        <div className="relative flex min-h-[550px] w-full flex-col justify-between overflow-hidden rounded-[22px] border border-[#dfc070]/50 bg-[radial-gradient(ellipse_at_50%_26%,#136345_0%,#0a3d2a_54%,#052117_100%)] p-3.5 shadow-[inset_0_0_64px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,244,205,0.22)] sm:p-5">
          {/* Subtle velvet oval felt outline & radial table spotlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-3 rounded-[999px] border border-[#e2c26d]/18"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_22%,rgba(245,207,107,0.08),transparent_58%)]"
          />

          {/* Top Felt Row: Live2D VIP Dealer + Status Pill + GTO Coach Toggle + Glowing Shoe Corner */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 sm:flex-nowrap">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:flex-nowrap">
              <Live2DTableHost
                hostId="blackjack"
                mood={hostMood}
                callout={hostCallout}
                compact
                className="w-full shrink-0 sm:w-auto sm:max-w-[236px]"
              />
              <span className="min-w-0 max-w-full flex-1 truncate rounded-full border border-[#d6b25e]/35 bg-[#061e15]/90 px-3.5 py-1.5 text-xs font-bold text-[#e7efe9] shadow-md backdrop-blur-sm">
                {message}
              </span>
              <button
                type="button"
                aria-pressed={coachEnabled}
                onClick={() => {
                  playSound('click')
                  setCoachEnabled((v) => !v)
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] font-black tracking-wide transition ${
                  coachEnabled
                    ? 'border-[#f5cf6b]/75 bg-[#f5cf6b]/20 text-[#fde68a] shadow-[0_0_16px_rgba(245,207,107,0.25)]'
                    : 'border-[#d6b25e]/25 bg-[#061e15]/80 text-[#9db8ab] hover:text-white'
                }`}
              >
                <Brain className="h-3.5 w-3.5" />
                <span>GTO Coach: {coachEnabled ? 'ON' : 'OFF'}</span>
              </button>
              {insuranceStake > 0 && (
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#f5cf6b]/60 bg-[#f5cf6b]/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#fde68a]">
                  <Shield className="h-3 w-3" />
                  Insured {formatCredits(insuranceStake)}
                </span>
              )}
            </div>
            <div className="shrink-0">
              <GlowingShoeCorner remaining={shoeCards.length} />
            </div>
          </div>

          {/* Floating Non-Blocking Celebratory Callouts (Side-Bet Pop-Wins + Gold BLACKJACK 3:2) */}
          <div className="pointer-events-none absolute inset-x-3 top-14 z-30 flex flex-col items-center gap-1.5">
            <AnimatePresence>
              {sideBetPopWins.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: -12, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.92 }}
                  role="status"
                  aria-live="polite"
                  className="flex flex-wrap items-center justify-center gap-2"
                >
                  {sideBetPopWins.map((hit) => (
                    <div
                      key={hit.id}
                      className={`inline-flex items-center gap-2 rounded-full border-2 px-4 py-1.5 text-xs font-black tracking-wide shadow-xl backdrop-blur-sm ${
                        hit.kind === 'poker213'
                          ? 'border-cyan-300 bg-gradient-to-r from-cyan-950/95 via-sky-900/95 to-cyan-950/95 text-cyan-100 shadow-[0_0_28px_rgba(34,211,238,0.45)]'
                          : 'border-fuchsia-300 bg-gradient-to-r from-fuchsia-950/95 via-purple-900/95 to-fuchsia-950/95 text-fuchsia-100 shadow-[0_0_28px_rgba(232,121,249,0.45)]'
                      }`}
                    >
                      <Crown className="h-3.5 w-3.5 text-amber-300" />
                      <span>
                        {handCount > 1 ? `H${hit.seatNumber} · ` : ''}
                        {hit.tier.toUpperCase()} ({hit.oddsLabel})
                      </span>
                      <span className="rounded-full bg-[#00e701]/20 px-2 py-0.5 text-[#86efac] tabular-nums">
                        +{formatCredits(hit.profit)}
                      </span>
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {hasNaturalBlackjackBanner && (
                <motion.div
                  key={`bj-burst-${bjCelebrationKey}`}
                  initial={{ opacity: 0, scale: 0.72, y: -10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 20 }}
                  className="inline-flex items-center gap-2 overflow-hidden rounded-full border-2 border-[#fde68a] bg-gradient-to-r from-[#b8861d] via-[#f8d774] to-[#c49222] px-5 py-1.5 text-xs font-black uppercase tracking-[0.22em] text-[#1c1303] shadow-[0_0_36px_rgba(245,207,107,0.68)]"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>BLACKJACK 3:2</span>
                  <Sparkles className="h-4 w-4" />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Floating Interactive Insurance 2:1 Prompt on Felt (0px shift to Hit/Stand/Double/Split) */}
          <AnimatePresence>
            {insurancePrompt && hands[0] && (
              <motion.div
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.94 }}
                role="dialog"
                aria-label="Insurance 2 to 1 prompt"
                className="pointer-events-auto absolute left-1/2 top-1/2 z-30 w-[min(280px,calc(100%-1.5rem))] -translate-x-1/2 -translate-y-1/2 space-y-2 rounded-2xl border border-[#f5cf6b]/80 bg-[#071c14]/96 p-3.5 shadow-[0_18px_48px_rgba(0,0,0,0.75)] backdrop-blur-md"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#f5cf6b]">
                  <Shield className="h-3.5 w-3.5" />
                  <span>Insurance · 2:1</span>
                </div>
                <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
                  Dealer shows Ace. Insure for{' '}
                  <strong className="text-white tabular-nums">{formatCredits(insuranceCost)}</strong>?
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={balance < insuranceCost}
                    onClick={() => handleInsuranceDecision(true)}
                    className="rounded-lg bg-[#f5cf6b] py-2 text-xs font-black text-[#171204] transition hover:brightness-110 disabled:opacity-40"
                  >
                    Insure
                  </button>
                  <button
                    type="button"
                    onClick={() => handleInsuranceDecision(false)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] py-2 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
                  >
                    No Thanks
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Dealer Hand Zone (Larger, Crisper Ivory Cards) */}
          <div className="relative z-10 my-2 flex w-full flex-col items-center gap-2.5">
            <div className="flex h-7 w-full items-center justify-center gap-2.5">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-[#d6c28e]">
                Dealer
              </span>
              {dealer.length > 0 && <HandPillBadge text={dealerBadgeText} tone={dealerBadgeTone} />}
            </div>

            {dealer.length === 0 ? (
              <IdleCardSlots label="Dealer card slots" />
            ) : (
              <div className="card-3d-stage flex h-[136px] w-full max-w-full items-center justify-center sm:h-[148px]">
                {dealer.map((card, idx) => (
                  <div
                    key={`dealer-${card.rank}-${card.suit}-${idx}`}
                    className={`card-3d-deal ${idx > 0 ? '-ml-9 sm:-ml-5' : ''}`}
                    style={{ zIndex: idx + 1, animationDelay: turboMode ? '0ms' : `${idx * 70}ms` }}
                  >
                    <PlayingCard
                      rank={card.rank}
                      suit={card.suit}
                      size="lg"
                      faceUp={!(round && idx === 1)}
                      dealDelay={idx * 0.075}
                      dealFrom="shoe"
                      turbo={turboMode}
                      className="brightness-[1.03] contrast-[1.06] drop-shadow-[0_14px_24px_rgba(0,0,0,0.58)]"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Center Embossed Curved Felt Imprint */}
          <div className="relative z-10 my-0.5">
            <EmeraldFeltRibbonArc />
          </div>

          {/* Player Multi-Hand Arena (1H | 2H | 3H) + Compact GTO Coach Bar */}
          <div className="relative z-10 flex flex-col gap-3">
            <div
              className={`grid w-full gap-3 ${
                displayedHands.length >= 3
                  ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'
                  : displayedHands.length === 2
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : 'grid-cols-1'
              }`}
            >
              {displayedHands.map((hand, idx) => {
                const isActiveHand = round && !insurancePrompt && idx === activeHandIndex && !hand.stood && !hand.busted
                const evalRes = hand.cards.length ? evaluateBlackjackHand(hand.cards, !hand.isSplit) : null

                let pillText = '0'
                let pillTone: 'neutral' | 'win' | 'bj' | 'lose' | 'push' = 'neutral'
                if (evalRes) {
                  if (hand.outcome === 'blackjack' || (!round && evalRes.isBlackjack && !hand.isSplit)) {
                    pillText = 'BJ · 21'
                    pillTone = 'bj'
                  } else if (round && evalRes.isBlackjack && !hand.isSplit) {
                    pillText = 'NAT 21'
                    pillTone = 'bj'
                  } else if (hand.outcome === 'win') {
                    pillText = `WIN · ${evalRes.total}`
                    pillTone = 'win'
                  } else if (hand.outcome === 'push') {
                    pillText = `PUSH · ${evalRes.total}`
                    pillTone = 'push'
                  } else if (evalRes.isBust) {
                    pillText = `BUST · ${evalRes.total}`
                    pillTone = 'lose'
                  } else if (hand.outcome === 'lose') {
                    pillText = `${evalRes.total}`
                    pillTone = 'lose'
                  } else if (evalRes.soft && evalRes.total < 21) {
                    pillText = `${evalRes.total - 10}/${evalRes.total}`
                    pillTone = 'neutral'
                  } else {
                    pillText = String(evalRes.total)
                    pillTone = evalRes.total === 21 ? 'win' : 'neutral'
                  }
                }

                return (
                  <div
                    key={hand.id}
                    className={`relative flex flex-col items-center gap-2 rounded-2xl border-2 p-3 transition ${
                      isActiveHand
                        ? 'border-[#f5cf6b] bg-[#082f21]/85 shadow-[0_0_32px_rgba(245,207,107,0.34)]'
                        : isMultiSeatLayout
                          ? 'border-[#d6b25e]/30 bg-[#051d14]/60'
                          : 'border-transparent'
                    }`}
                  >
                    {/* Active Hand Spotlight + Inline GTO Coach Optimal Move Pill */}
                    <div className="flex min-h-[24px] flex-wrap items-center justify-center gap-1.5">
                      {isActiveHand && isMultiSeatLayout && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#f5cf6b]/75 bg-[#f5cf6b]/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#fde68a]">
                          <Sparkles className="h-3 w-3" />
                          <span>Active · Hand {idx + 1}</span>
                        </span>
                      )}

                      {isActiveHand && coachEnabled && strategyHint && (
                        <span
                          aria-label={`GTO Coach recommends ${strategyHint.action}`}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider shadow-md ${ACTION_BADGE_STYLES[strategyHint.action]}`}
                        >
                          <Brain className="h-3 w-3" />
                          <span>GTO: {strategyHint.action}</span>
                        </span>
                      )}

                      {hand.sideBetHits &&
                        hand.sideBetHits.map((hit) => (
                          <span
                            key={`badge-${hit.id}`}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-300/70 bg-amber-500/20 px-2 py-0.5 text-[9.5px] font-black uppercase text-amber-100"
                          >
                            {hit.tier} {hit.oddsLabel}
                          </span>
                        ))}
                    </div>

                    {hand.cards.length === 0 ? (
                      <IdleCardSlots
                        label={`Player hand ${idx + 1} card slots`}
                        compact={useCompactCardSize}
                      />
                    ) : (
                      <div
                        className={`card-3d-stage flex max-w-full items-center justify-center ${
                          useCompactCardSize ? 'h-[124px] sm:h-[136px]' : 'h-[136px] sm:h-[148px]'
                        }`}
                      >
                        {hand.cards.map((card, cardIdx) => {
                          const isWinningHand = hand.outcome === 'win' || hand.outcome === 'blackjack'
                          return (
                            <div
                              key={`${hand.id}-${card.rank}-${card.suit}-${cardIdx}`}
                              className={`card-3d-deal ${
                                isWinningHand ? 'card-3d-win-glow rounded-[12px]' : ''
                              } ${
                                cardIdx > 0
                                  ? hand.cards.length >= 5
                                    ? '-ml-11 sm:-ml-9'
                                    : hand.cards.length >= 4
                                      ? '-ml-9 sm:-ml-7'
                                      : useCompactCardSize
                                        ? '-ml-7 sm:-ml-6'
                                        : '-ml-5 sm:-ml-4'
                                  : ''
                              }`}
                              style={{
                                zIndex: cardIdx + 1,
                                animationDelay: turboMode ? '0ms' : `${cardIdx * 70}ms`,
                              }}
                            >
                              <PlayingCard
                                rank={card.rank}
                                suit={card.suit}
                                size={playerCardSize}
                                faceUp
                                dealDelay={cardIdx * 0.075}
                                dealFrom="shoe"
                                outcome={hand.outcome}
                                highlighted={isActiveHand || hand.outcome === 'blackjack'}
                                turbo={turboMode}
                                className="brightness-[1.03] contrast-[1.06] drop-shadow-[0_14px_24px_rgba(0,0,0,0.58)]"
                              />
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* Clay Chip Stack Betting Circle + Side Bet Chips */}
                    <BettingCircleChips
                      stake={hand.stake}
                      active={isActiveHand}
                      sidePP={perfectPairsStake}
                      side213={poker213Stake}
                    />

                    <div className="flex min-h-[28px] flex-wrap items-center justify-center gap-1.5">
                      <span className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#d6c28e]">
                        {isMultiSeatLayout
                          ? hand.isSplit
                            ? `Split H${idx + 1}`
                            : `Hand ${idx + 1}`
                          : 'Player'}
                      </span>

                      {evalRes && <HandPillBadge text={pillText} tone={pillTone} />}

                      {hand.isSplit && (
                        <span className="rounded-full border border-[#38bdf8]/55 bg-[#38bdf8]/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#7dd3fc]">
                          Split
                        </span>
                      )}

                      {hand.doubled && (
                        <span className="rounded-full border border-[#f5cf6b]/60 bg-[#f5cf6b]/18 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#fde68a]">
                          Double 2×
                        </span>
                      )}

                      {hand.stake > 0 && (
                        <span className="rounded-full border border-[#d6b25e]/35 bg-[#051d14]/90 px-2 py-0.5 text-[10.5px] font-bold text-[#e7efe9] tabular-nums">
                          {formatCredits(hand.stake)}
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Sleek Horizontal GTO Basic-Strategy Coach Strip (fixed height so Deal/Stand causes 0px shift) */}
            <AnimatePresence>
              {coachEnabled && (
                <motion.aside
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  aria-label="Live GTO Basic Strategy Coach"
                  className="flex h-[88px] w-full flex-col justify-start overflow-hidden rounded-2xl border border-[#d6b25e]/40 bg-[#061e15]/92 px-3.5 py-2.5 shadow-[0_10px_28px_rgba(0,0,0,0.45)] backdrop-blur-sm sm:h-[64px]"
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                    <div className="flex h-6 shrink-0 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap sm:w-[270px]">
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-[#f5cf6b]">
                        <Brain className="h-3.5 w-3.5 shrink-0" />
                        GTO Coach · 6D S17
                      </span>
                      {strategyHint && (
                        <span
                          className={`inline-flex shrink-0 items-center rounded-lg border px-2 py-0.5 text-[10px] font-black tracking-[0.14em] ${ACTION_BADGE_STYLES[strategyHint.action]}`}
                        >
                          {strategyHint.action}
                        </span>
                      )}
                      {strategyHint && (
                        <span className="truncate text-[10.5px] font-bold capitalize text-[#c7ddd0] tabular-nums">
                          {strategyHint.handType} {strategyHint.total} vs {dealer[0]?.rank}
                        </span>
                      )}
                    </div>

                    <p className="min-w-0 flex-1 line-clamp-2 text-[11px] leading-snug text-[#e2ece6] sm:text-right">
                      {strategyHint
                        ? strategyHint.rationale
                        : insurancePrompt
                          ? 'GTO note: Insurance carries ~7.4% house edge in 6D S17 — declining preserves EV.'
                          : 'Deal 1–3 hands to get live mathematically optimal Hit, Stand, Double, or Split advice.'}
                    </p>
                  </div>
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md) */}
      <div
        data-mobile-thumb-bar="blackjack-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {insurancePrompt && hands[0] ? (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={balance < insuranceCost}
              onClick={() => {
                triggerHaptic('tap')
                handleInsuranceDecision(true)
              }}
              className="min-h-[44px] rounded-xl bg-[#f5cf6b] px-3 py-2 text-xs font-black text-[#171204] active:scale-[0.98] disabled:opacity-40"
            >
              Insure · {formatCredits(insuranceCost)}
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap')
                handleInsuranceDecision(false)
              }}
              className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] active:scale-[0.98]"
            >
              No Insurance
            </button>
          </div>
        ) : canAct ? (
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={hit}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-1.5 py-1.5 text-xs font-black active:scale-[0.97] ${
                strategyHint?.action === 'HIT'
                  ? 'border-[#10d978] bg-[#10d978]/20 text-[#6ee7b7] ring-1 ring-[#10d978]'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-white'
              }`}
            >
              <span>Hit</span>
            </button>
            <button
              type="button"
              onClick={stand}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-1.5 py-1.5 text-xs font-black active:scale-[0.97] ${
                strategyHint?.action === 'STAND'
                  ? 'border-[#ef4466] bg-[#ef4466]/20 text-[#fda4af] ring-1 ring-[#ef4466]'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-white'
              }`}
            >
              <span>Stand</span>
            </button>
            <button
              type="button"
              disabled={!canDouble}
              onClick={doubleDown}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-1.5 py-1.5 text-xs font-black active:scale-[0.97] disabled:opacity-35 ${
                strategyHint?.action === 'DOUBLE'
                  ? 'border-[#f5cf6b] bg-[#f5cf6b]/20 text-[#fde68a] ring-1 ring-[#f5cf6b]'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[#fde68a]'
              }`}
            >
              <span>Double</span>
            </button>
            <button
              type="button"
              disabled={!canSplit}
              onClick={splitPair}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-1.5 py-1.5 text-xs font-black active:scale-[0.97] disabled:opacity-35 ${
                strategyHint?.action === 'SPLIT'
                  ? 'border-[#38bdf8] bg-[#38bdf8]/20 text-[#7dd3fc] ring-1 ring-[#38bdf8]'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[#7dd3fc]'
              }`}
            >
              <span>Split</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <div className="flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
              <button
                type="button"
                aria-label="Decrease stake"
                onClick={() => {
                  triggerHaptic('tap')
                  playSound('click')
                  setDockStake((prev) => Math.max(1, round2(prev >= 10 ? prev / 2 : prev - 1)))
                }}
                className="grid h-9 w-8 place-items-center rounded-lg bg-[var(--bg-panel)] text-sm font-black text-white active:scale-95"
              >
                −
              </button>
              <span className="min-w-[54px] px-1 text-center font-mono text-xs font-black text-[#f5cf6b] tabular-nums">
                {dockStake} GC
              </span>
              <button
                type="button"
                aria-label="Increase stake"
                onClick={() => {
                  triggerHaptic('tap')
                  playSound('click')
                  setDockStake((prev) =>
                    Math.min(Math.max(1, balance), round2(prev < 5 ? prev + 1 : prev * 2)),
                  )
                }}
                className="grid h-9 w-8 place-items-center rounded-lg bg-[var(--bg-panel)] text-sm font-black text-white active:scale-95"
              >
                +
              </button>
            </div>
            <button
              type="button"
              disabled={round || dockStake <= 0 || dockStake * handCount > balance}
              onClick={() => deal(dockStake)}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
            >
              <span className="truncate">
                {round ? 'Dealing…' : `Deal ${handCount > 1 ? `${handCount}H · ` : ''}${formatCredits(round2(dockStake * handCount))}`}
              </span>
            </button>
          </div>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="blackjack"
        gameTitle="Blackjack"
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default BlackjackGame
