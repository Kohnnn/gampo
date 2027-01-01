import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  Award,
  Brain,
  Calculator,
  ChevronRight,
  Grid3X3,
  History,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextFloat, shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import {
  buildRangeMatrix,
  calculateIcm,
  canonicalizeHand,
  EXPLOIT_MODES,
  formatScenarioLabel,
  getAvailableScenarios,
  getCachedDatasets,
  getGtoAdvice,
  gradeDecision,
  ICM_PRESETS,
  loadGtoDatasets,
  normalizeCardCode,
  POKER_POSITIONS,
  summarizeSessionGrades,
  type DecisionGrade,
  type DecisionGradeTier,
  type ExploitMode,
  type GradedDecisionEntry,
  type GtoAdvice,
  type GtoStreet,
  type HandHistoryRecord,
  type PokerPosition,
  type PostflopDataset,
  type PreflopDataset,
  type RangeMatrixCell,
} from '../../core/pokerGto'
// @ts-expect-error pokersolver ships without TypeScript declarations
import pokerSolver from 'pokersolver'

export type PokerSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export interface PokerCard {
  rank: string
  suit: PokerSuit
}

export type PokerStreet = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown'
type GtoDockTab = 'coach' | 'matrix' | 'grader' | 'icm'

interface BotSeat {
  id: number
  name: string
  avatar: string
  cards: PokerCard[]
  folded: boolean
  lastAction: string
  stack: number
  handName?: string
  isWinner?: boolean
}

const SUITS: PokerSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
const SHORT_SUIT: Record<PokerSuit, string> = { clubs: 'c', diamonds: 'd', hearts: 'h', spades: 's' }
const SUIT_SYMBOL: Record<PokerSuit, string> = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' }
const RANK_ORDER = '23456789TJQKA'

export const POKER_BOT_PROFILES = [
  { id: 0, name: 'Elena', avatar: '/assets/games/poker/poker-avatar-1.webp' },
  { id: 1, name: 'Marcus', avatar: '/assets/games/poker/poker-avatar-2.webp' },
  { id: 2, name: 'Sora', avatar: '/assets/games/poker/poker-avatar-3.webp' },
  { id: 3, name: 'Viktor', avatar: '/assets/games/poker/poker-avatar-4.webp' },
  { id: 4, name: 'Nadia', avatar: '/assets/games/poker/poker-avatar-5.webp' },
] as const

const STREETS: readonly PokerStreet[] = ['preflop', 'flop', 'turn', 'river', 'showdown']

function seatToHeroPosition(dealerSeat: number): PokerPosition {
  const offset = (5 - (dealerSeat % 6) + 6) % 6
  const map: PokerPosition[] = ['BTN', 'SB', 'BB', 'UTG', 'MP', 'CO']
  return map[offset] ?? 'BTN'
}

function makeDeck(): PokerCard[] {
  return shuffle(
    'poker:deck',
    SUITS.flatMap((suit) => RANKS.map((rank) => ({ rank, suit }))),
  )
}

function toSolverCards(cards: readonly PokerCard[]): string[] {
  return cards.map((card) => `${card.rank === '10' ? 'T' : card.rank}${SHORT_SUIT[card.suit]}`)
}

function solveHand(cards: readonly PokerCard[]): { rank: number; name: string; descr?: string } {
  const solved = (
    pokerSolver as { Hand: { solve: (c: string[]) => { rank: number; name: string; descr?: string } } }
  ).Hand.solve(toSolverCards(cards))
  return solved
}

export function describePokerStrength(hero: readonly PokerCard[], board: readonly PokerCard[]): string {
  if (hero.length < 2) return 'Ready to Deal'
  const all = [...hero, ...board]
  if (all.length < 5) {
    const [a, b] = hero
    if (a.rank === b.rank) return `Pocket ${a.rank === 'T' ? '10' : a.rank}s`
    const suited = a.suit === b.suit
    const diff = Math.abs(RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank))
    if (suited && diff === 1) return 'Suited Connectors'
    if (suited) return 'Suited High Cards'
    if (a.rank === 'A' || b.rank === 'A') return 'Ace High'
    return 'Pre-Flop Hand'
  }
  try {
    const solved = solveHand(all)
    if (board.length < 5) {
      const suitCounts = new Map<PokerSuit, number>()
      all.forEach((c) => suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1))
      const hasFlushDraw = Array.from(suitCounts.values()).some((cnt) => cnt === 4) && !solved.name.includes('Flush')
      if (hasFlushDraw) return `${solved.name} · Flush Draw`
    }
    return solved.name
  } catch {
    return 'High Card'
  }
}

function botActionBadgeTone(action: string): string {
  const upper = action.toUpperCase()
  if (upper.startsWith('FOLD')) return 'border-[#ed4163]/60 bg-[#ed4163]/20 text-[#ff8fa3]'
  if (upper.startsWith('RAISE') || upper.startsWith('BB') || upper.startsWith('SB'))
    return 'border-[#ffce00]/65 bg-[#ffce00]/20 text-[#ffce00]'
  if (upper.startsWith('CALL')) return 'border-[#00e701]/60 bg-[#00e701]/18 text-[#00e701]'
  if (upper.startsWith('CHECK')) return 'border-[#1475e1]/65 bg-[#1475e1]/20 text-[#7cc4ff]'
  return 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
}

function gradeBadgeClass(grade: DecisionGradeTier): string {
  switch (grade) {
    case 'Optimal':
      return 'border-[#00e701]/50 bg-[#00e701]/15 text-[#00e701]'
    case 'Acceptable':
      return 'border-[#1475e1]/50 bg-[#1475e1]/15 text-[#7cc4ff]'
    case 'Inaccuracy':
      return 'border-[#ffce00]/55 bg-[#ffce00]/15 text-[#ffce00]'
    case 'Blunder':
      return 'border-[#ed4163]/60 bg-[#ed4163]/18 text-[#ff8fa3]'
  }
}

function formatCodeBadge(code: string): { text: string; isRed: boolean } {
  const rank = code[0] === 'T' ? '10' : code[0]
  const suit = code[1]
  const symbol = suit === 's' ? '♠' : suit === 'h' ? '♥' : suit === 'd' ? '♦' : '♣'
  return { text: `${rank}${symbol}`, isRed: suit === 'h' || suit === 'd' }
}

function CrispPokerCard({
  card,
  hidden = false,
  size = 'md',
  index = 0,
  turbo = false,
}: {
  card: PokerCard
  hidden?: boolean
  size?: 'sm' | 'md'
  index?: number
  turbo?: boolean
}) {
  const displayRank = card.rank === 'T' ? '10' : card.rank
  const red = card.suit === 'hearts' || card.suit === 'diamonds'
  const symbol = SUIT_SYMBOL[card.suit]
  const toneClass = red ? 'text-[#dc2626]' : 'text-[#0f172a]'
  const dims =
    size === 'sm'
      ? 'h-[58px] w-[42px] rounded-[6px] p-1'
      : 'h-[98px] w-[70px] rounded-[9px] p-1.5 sm:h-[108px] sm:w-[76px]'

  if (hidden) {
    return (
      <div
        aria-label="Facedown card"
        className={`flex shrink-0 items-center justify-center border border-[#d6b25e]/70 bg-gradient-to-br from-[#173042] via-[#0f212e] to-[#0a1620] shadow-md ${dims}`}
      >
        <div className="h-full w-full rounded-[4px] border border-[#d6b25e]/40 bg-[#122634]" />
      </div>
    )
  }

  return (
    <motion.div
      initial={turbo ? { opacity: 0, scale: 0.94 } : { opacity: 0, y: -16, rotateY: -78, scale: 0.88 }}
      animate={{ opacity: 1, y: 0, rotateY: 0, scale: 1 }}
      transition={
        turbo
          ? { duration: 0.08 }
          : { type: 'spring', stiffness: 260, damping: 20, delay: index * 0.09 }
      }
      aria-label={`${displayRank} of ${card.suit}`}
      className={`relative flex shrink-0 select-none flex-col justify-between overflow-hidden border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] to-[#f4f7fa] shadow-[0_10px_20px_rgba(0,0,0,0.42),inset_0_1px_0_#ffffff] ${dims} ${toneClass}`}
    >
      <div className="flex flex-col items-start leading-none">
        <span className={size === 'sm' ? 'text-[10px] font-black' : 'text-[14px] font-black sm:text-[16px]'}>
          {displayRank}
        </span>
        <span className={size === 'sm' ? 'text-[9px] leading-none' : 'text-[12px] leading-none'}>
          {symbol}
        </span>
      </div>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span
          className={
            size === 'sm' ? 'text-[18px] leading-none opacity-90' : 'text-[30px] leading-none opacity-95 sm:text-[34px]'
          }
        >
          {symbol}
        </span>
      </div>
      {size === 'md' && (
        <div className="flex rotate-180 flex-col items-start self-end leading-none">
          <span className="text-[14px] font-black sm:text-[16px]">{displayRank}</span>
          <span className="text-[12px] leading-none">{symbol}</span>
        </div>
      )}
    </motion.div>
  )
}

function CardRow({
  cards,
  hidden = false,
  size = 'md',
  turbo = false,
}: {
  cards: PokerCard[]
  hidden?: boolean
  size?: 'sm' | 'md'
  turbo?: boolean
}) {
  return (
    <div className="flex justify-center gap-1.5 [perspective:900px]">
      {cards.map((card, i) => (
        <CrispPokerCard
          key={`${card.rank}-${card.suit}-${i}`}
          card={card}
          hidden={hidden}
          size={size}
          index={i}
          turbo={turbo}
        />
      ))}
    </div>
  )
}

function FrequencyBar({
  fold,
  call,
  raise,
  toCall,
  compact = false,
}: {
  fold: number
  call: number
  raise: number
  toCall: number
  compact?: boolean
}) {
  const foldPct = Math.round(fold * 100)
  const callPct = Math.round(call * 100)
  const raisePct = Math.max(0, 100 - foldPct - callPct)
  const callLabel = toCall > 0 ? 'Call' : 'Check'
  const raiseLabel = toCall > 0 ? 'Raise' : 'Bet / Raise'

  return (
    <div className="space-y-1.5">
      <div
        className={`flex w-full overflow-hidden rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] ${
          compact ? 'h-2.5' : 'h-3.5'
        }`}
      >
        {foldPct > 0 && (
          <div
            style={{ width: `${foldPct}%` }}
            className="h-full bg-[#ed4163] transition-all duration-300"
            title={`Fold ${foldPct}%`}
          />
        )}
        {callPct > 0 && (
          <div
            style={{ width: `${callPct}%` }}
            className="h-full bg-[#1475e1] transition-all duration-300"
            title={`${callLabel} ${callPct}%`}
          />
        )}
        {raisePct > 0 && (
          <div
            style={{ width: `${raisePct}%` }}
            className="h-full bg-[#00e701] transition-all duration-300"
            title={`${raiseLabel} ${raisePct}%`}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold tabular-nums">
        <span className="inline-flex items-center gap-1.5 text-[#ff8fa3]">
          <span className="h-2 w-2 rounded-full bg-[#ed4163]" />
          Fold {foldPct}%
        </span>
        <span className="inline-flex items-center gap-1.5 text-[#7cc4ff]">
          <span className="h-2 w-2 rounded-full bg-[#1475e1]" />
          {callLabel} {callPct}%
        </span>
        <span className="inline-flex items-center gap-1.5 text-[#00e701]">
          <span className="h-2 w-2 rounded-full bg-[#00e701]" />
          {raiseLabel} {raisePct}%
        </span>
      </div>
    </div>
  )
}

export function PokerGame() {
  const [mode, setMode] = useState<'Practice Ring' | '6-Max SNG'>('Practice Ring')
  const [street, setStreet] = useState<PokerStreet>('idle')
  const [deck, setDeck] = useState<PokerCard[]>(() => makeDeck())
  const [hero, setHero] = useState<PokerCard[]>([])
  const [community, setCommunity] = useState<PokerCard[]>([])
  const [bots, setBots] = useState<BotSeat[]>(() =>
    POKER_BOT_PROFILES.map((p) => ({
      ...p,
      cards: [],
      folded: false,
      lastAction: 'Ready',
      stack: 500,
    })),
  )
  const [dealerSeat, setDealerSeat] = useState(5)
  const [pot, setPot] = useState(0)
  const [bigBlind, setBigBlind] = useState(10)
  const [heroCommitted, setHeroCommitted] = useState(0)
  const [toCall, setToCall] = useState(0)
  const [raiseAmount, setRaiseAmount] = useState(20)
  const [heroTurn, setHeroTurn] = useState(false)
  const [heroWonShowdown, setHeroWonShowdown] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [message, setMessage] = useState('Place a practice blind stake to deal 6-Max Hold’em')
  const [results, setResults] = useState<BetResult[]>([])

  // --- GTO Solver Suite State ---
  const [gtoEnabled, setGtoEnabled] = useState(true)
  const [gtoTab, setGtoTab] = useState<GtoDockTab>('coach')
  const [exploitMode, setExploitMode] = useState<ExploitMode>('balanced')
  const [preflopData, setPreflopData] = useState<PreflopDataset>(() => getCachedDatasets().preflop)
  const [postflopData, setPostflopData] = useState<PostflopDataset>(() => getCachedDatasets().postflop)
  const [matrixPosition, setMatrixPosition] = useState<PokerPosition>('BTN')
  const [matrixScenario, setMatrixScenario] = useState<string>('rfi')
  const [inspectedHand, setInspectedHand] = useState<string>('AKs')

  const [handCounter, setHandCounter] = useState(0)
  const [currentHandDecisions, setCurrentHandDecisions] = useState<GradedDecisionEntry[]>([])
  const [lastGrade, setLastGrade] = useState<DecisionGrade | null>(null)
  const [handHistory, setHandHistory] = useState<HandHistoryRecord[]>([])
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null)

  const [icmStacks, setIcmStacks] = useState<number[]>(() => [...ICM_PRESETS[1].stacks])
  const [icmPayouts, setIcmPayouts] = useState<number[]>(() => [...ICM_PRESETS[1].payouts])

  const currentDecisionsRef = useRef<GradedDecisionEntry[]>([])
  const handCounterRef = useRef(0)
  const timerRef = useRef<number | null>(null)
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  useEffect(() => {
    let active = true
    loadGtoDatasets().then(({ preflop, postflop }) => {
      if (!active) return
      setPreflopData(preflop)
      setPostflopData(postflop)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const roundActive = street !== 'idle' && street !== 'showdown'
  const heroPosition = useMemo(() => seatToHeroPosition(dealerSeat), [dealerSeat])
  const heroHandCode = useMemo(
    () => (hero.length >= 2 ? canonicalizeHand(hero[0], hero[1]) : null),
    [hero],
  )
  const activeOpponents = useMemo(
    () => Math.max(1, bots.filter((b) => !b.folded).length),
    [bots],
  )
  const strengthBadge = useMemo(() => describePokerStrength(hero, community), [hero, community])
  const expectedMult = heroCommitted > 0 && pot > 0 ? Math.max(2, round2((pot * 0.96) / heroCommitted)) : 3.5

  const liveAdvice: GtoAdvice | null = useMemo(() => {
    if (hero.length < 2 || street === 'idle') return null
    const coachStreet: GtoStreet =
      street === 'showdown'
        ? community.length >= 5
          ? 'river'
          : community.length === 4
            ? 'turn'
            : community.length === 3
              ? 'flop'
              : 'preflop'
        : street
    const effectiveStack = Math.max(50, Math.min(Math.max(balance, 50), 500))
    return getGtoAdvice(
      {
        hero,
        board: community,
        street: coachStreet,
        position: heroPosition,
        pot: Math.max(bigBlind, pot),
        toCall: street === 'showdown' ? 0 : toCall,
        effectiveStack,
        bigBlind,
        opponents: activeOpponents,
        exploitMode,
        seed: `table:${handCounter}:${coachStreet}:${heroHandCode ?? ''}:${community.length}:${activeOpponents}`,
        samples: 260,
      },
      { preflop: preflopData, postflop: postflopData },
    )
  }, [
    hero,
    community,
    street,
    heroPosition,
    pot,
    toCall,
    balance,
    bigBlind,
    activeOpponents,
    exploitMode,
    handCounter,
    heroHandCode,
    preflopData,
    postflopData,
  ])

  const availableMatrixScenarios = useMemo(
    () => getAvailableScenarios(preflopData, matrixPosition),
    [preflopData, matrixPosition],
  )

  const resolvedMatrixScenario = useMemo(() => {
    if (availableMatrixScenarios.includes(matrixScenario)) return matrixScenario
    return availableMatrixScenarios[0] ?? 'rfi'
  }, [availableMatrixScenarios, matrixScenario])

  const rangeMatrix = useMemo(
    () => buildRangeMatrix(preflopData, matrixPosition, resolvedMatrixScenario, exploitMode),
    [preflopData, matrixPosition, resolvedMatrixScenario, exploitMode],
  )

  const inspectedCell: RangeMatrixCell = useMemo(() => {
    return (
      rangeMatrix.cells.find((c) => c.hand === inspectedHand) ??
      rangeMatrix.cells[0]
    )
  }, [rangeMatrix.cells, inspectedHand])

  const sessionGrades = useMemo(
    () => summarizeSessionGrades(handHistory, currentHandDecisions),
    [handHistory, currentHandDecisions],
  )

  const selectedHistoryRecord = useMemo(
    () => handHistory.find((h) => h.id === selectedHistoryId) ?? handHistory[0] ?? null,
    [handHistory, selectedHistoryId],
  )

  const icmResult = useMemo(() => calculateIcm(icmStacks, icmPayouts), [icmStacks, icmPayouts])

  const archiveCompletedHand = (
    finalBoard: PokerCard[],
    finalPot: number,
    committed: number,
    payout: number,
    outcome: 'win' | 'loss' | 'fold',
    heroCardsSnapshot: PokerCard[],
    posSnapshot: PokerPosition,
  ) => {
    const decisions = [...currentDecisionsRef.current]
    const avgAcc =
      decisions.length > 0
        ? round2(decisions.reduce((sum, d) => sum + d.accuracyScore, 0) / decisions.length)
        : 100
    const totalLoss = round2(decisions.reduce((sum, d) => sum + d.evLossBb, 0))
    const code =
      heroCardsSnapshot.length >= 2
        ? canonicalizeHand(heroCardsSnapshot[0], heroCardsSnapshot[1]) ?? '??'
        : '??'

    const record: HandHistoryRecord = {
      id: `hand-${Date.now()}-${handCounterRef.current}`,
      handNumber: handCounterRef.current,
      timestamp: Date.now(),
      heroCards: heroCardsSnapshot
        .map(normalizeCardCode)
        .filter((c): c is string => c !== null),
      heroHandCode: code,
      position: posSnapshot,
      exploitMode,
      finalBoard: finalBoard
        .map(normalizeCardCode)
        .filter((c): c is string => c !== null),
      pot: finalPot,
      heroNet: round2(payout - committed),
      outcome,
      decisions,
      averageAccuracy: avgAcc,
      totalEvLossBb: totalLoss,
    }

    setHandHistory((prev) => [record, ...prev].slice(0, 25))
    setSelectedHistoryId(record.id)
    currentDecisionsRef.current = []
    setCurrentHandDecisions([])
  }

  const dealNewHand = (blindStake: number) => {
    if (roundActive || !placeStake(blindStake, 'poker')) return
    setBigWin(null)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)

    const freshDeck = makeDeck()
    const nextHero = [freshDeck.shift()!, freshDeck.shift()!]
    const nextBots: BotSeat[] = POKER_BOT_PROFILES.map((profile, idx) => ({
      ...profile,
      cards: [freshDeck.shift()!, freshDeck.shift()!],
      folded: false,
      lastAction: idx === 0 ? `SB ${round2(blindStake / 2)}` : idx === 1 ? `BB ${blindStake}` : 'CALL',
      stack: 500,
      handName: undefined,
      isWinner: false,
    }))

    const nextDealerSeat = (dealerSeat + 1) % 6
    const nextHandNum = handCounterRef.current + 1
    handCounterRef.current = nextHandNum
    currentDecisionsRef.current = []

    const initialPot = round2(blindStake * 3.5)
    setHandCounter(nextHandNum)
    setCurrentHandDecisions([])
    setLastGrade(null)
    setBigBlind(Math.max(1, blindStake))
    setDeck(freshDeck)
    setHero(nextHero)
    setBots(nextBots)
    setCommunity([])
    setDealerSeat(nextDealerSeat)
    setPot(initialPot)
    setHeroCommitted(blindStake)
    setToCall(blindStake)
    setRaiseAmount(Math.max(10, round2(blindStake * 2)))
    setStreet('preflop')
    setHeroTurn(true)
    setHeroWonShowdown(false)
    const dealtCode = canonicalizeHand(nextHero[0], nextHero[1])
    if (dealtCode) setInspectedHand(dealtCode)
    setMessage('Pre-Flop · Fold, Call, or Raise')
    playSound('deal')
  }

  const finishShowdown = (
    finalBoard: PokerCard[],
    finalBots: BotSeat[],
    finalPot: number,
    committed: number,
    heroFolded: boolean,
  ) => {
    const activeBots = finalBots.filter((b) => !b.folded)
    let heroPayout = 0
    let heroWinFlag = false
    let heroHandName = describePokerStrength(hero, finalBoard)

    if (!heroFolded) {
      try {
        const heroSolved = solveHand([...hero, ...finalBoard])
        heroHandName = heroSolved.name
        const evaluatedBots = activeBots.map((b) => ({
          id: b.id,
          solved: solveHand([...b.cards, ...finalBoard]),
        }))
        const bestRank = Math.max(heroSolved.rank, ...evaluatedBots.map((eb) => eb.solved.rank))
        const winningBotIds = new Set(evaluatedBots.filter((eb) => eb.solved.rank === bestRank).map((eb) => eb.id))
        const heroIsWinner = heroSolved.rank === bestRank
        const totalWinners = (heroIsWinner ? 1 : 0) + winningBotIds.size

        if (heroIsWinner) {
          heroWinFlag = true
          heroPayout = round2((finalPot * 0.96) / Math.max(1, totalWinners))
        }

        setBots(
          finalBots.map((b) => {
            const match = evaluatedBots.find((eb) => eb.id === b.id)
            return {
              ...b,
              handName: b.folded ? 'FOLD' : match?.solved.name,
              isWinner: winningBotIds.has(b.id),
            }
          }),
        )
      } catch {
        heroWinFlag = true
        heroPayout = round2(finalPot * 0.5)
      }
    } else {
      setBots(finalBots)
    }

    if (heroPayout > 0) {
      creditReturn(heroPayout, 'poker', { street: 'showdown', hand: heroHandName })
    }

    const mult = committed > 0 ? round2(heroPayout / committed) : 0
    if (heroWinFlag && mult >= 5) {
      setBigWin({ amount: heroPayout, multiplier: mult })
    }

    const result: BetResult = {
      id: `poker-${Date.now()}`,
      game: 'poker',
      stake: committed,
      payout: heroPayout,
      net: round2(heroPayout - committed),
      multiplier: mult,
      won: heroPayout > committed,
      createdAt: Date.now(),
      meta: { hand: heroHandName, folded: heroFolded, mode },
    }

    archiveCompletedHand(
      finalBoard,
      finalPot,
      committed,
      heroPayout,
      heroFolded ? 'fold' : heroWinFlag ? 'win' : 'loss',
      hero,
      heroPosition,
    )

    setResults((old) => [result, ...old].slice(0, 10))
    setCommunity(finalBoard)
    setStreet('showdown')
    setHeroTurn(false)
    setHeroWonShowdown(heroWinFlag)
    setToCall(0)
    setMessage(
      heroFolded
        ? 'You folded · Deal a new hand'
        : heroWinFlag
          ? `Showdown Win! ${heroHandName} takes ${formatCredits(heroPayout)}`
          : `Showdown · Your ${heroHandName} was beaten`,
    )
    playSound(heroWinFlag ? 'bigwin' : 'lose')
  }

  const handleAction = (action: 'fold' | 'check-call' | 'raise') => {
    if (!heroTurn || !roundActive) return

    // Record & grade Hero's decision against live GTO solver before advancing
    if (liveAdvice && (street === 'preflop' || street === 'flop' || street === 'turn' || street === 'river')) {
      const potBb = Math.max(1, pot / Math.max(1, bigBlind))
      const grade = gradeDecision(action, liveAdvice, potBb, toCall)
      setLastGrade(grade)
      const entry: GradedDecisionEntry = {
        street,
        action: grade.chosenAction,
        grade: grade.grade,
        evLossBb: grade.evLossBb,
        accuracyScore: grade.accuracyScore,
        recommendedAction: liveAdvice.recommendedAction,
        frequencies: liveAdvice.frequencies,
        sizingAdvice: liveAdvice.sizingAdvice,
        rationale: liveAdvice.rationale,
        equityPct: round2(liveAdvice.equity.equity * 100),
        potOddsPct: liveAdvice.potOddsPct,
        pot,
        toCall,
        boardCodes: community.map(normalizeCardCode).filter((c): c is string => c !== null),
        timestamp: Date.now(),
      }
      currentDecisionsRef.current = [...currentDecisionsRef.current, entry]
      setCurrentHandDecisions(currentDecisionsRef.current)
    }

    setHeroTurn(false)

    if (action === 'fold') {
      playSound('lose')
      finishShowdown(community, bots, pot, heroCommitted, true)
      return
    }

    const extraStake = action === 'raise' ? round2(raiseAmount) : round2(toCall)
    if (extraStake > 0) {
      if (!placeStake(extraStake, 'poker')) {
        setHeroTurn(true)
        return
      }
      playSound('chip')
    } else {
      playSound('click')
    }

    const nextCommitted = round2(heroCommitted + extraStake)
    setHeroCommitted(nextCommitted)
    setMessage('Opponents acting…')

    timerRef.current = window.setTimeout(() => {
      let botAddedPot = 0
      const updatedBots = bots.map((bot) => {
        if (bot.folded) return bot
        const r = nextFloat(`poker:bot:${bot.id}:${street}:${Date.now()}`)
        const foldChance = action === 'raise' ? 0.34 : 0.16
        if (r < foldChance) {
          return { ...bot, folded: true, lastAction: 'FOLD' }
        }
        if (r > 0.88 && extraStake > 0) {
          const raiseVal = round2(extraStake * 1.5)
          botAddedPot += raiseVal
          return { ...bot, lastAction: `RAISE ${raiseVal}` }
        }
        const botCall = extraStake > 0 ? extraStake : 0
        botAddedPot += botCall
        return {
          ...bot,
          lastAction: botCall > 0 ? `CALL ${botCall}` : 'CHECK',
        }
      })

      const nextPot = round2(pot + extraStake + botAddedPot)
      setPot(nextPot)
      setBots(updatedBots)

      if (updatedBots.every((b) => b.folded)) {
        const winPot = round2(nextPot * 0.96)
        creditReturn(winPot, 'poker', { reason: 'all-bots-folded', street })
        const mult = nextCommitted > 0 ? round2(winPot / nextCommitted) : 0
        if (mult >= 5) {
          setBigWin({ amount: winPot, multiplier: mult })
        }
        const result: BetResult = {
          id: `poker-${Date.now()}`,
          game: 'poker',
          stake: nextCommitted,
          payout: winPot,
          net: round2(winPot - nextCommitted),
          multiplier: mult,
          won: true,
          createdAt: Date.now(),
          meta: { reason: 'all-bots-folded', street },
        }
        archiveCompletedHand(community, nextPot, nextCommitted, winPot, 'win', hero, heroPosition)
        setResults((old) => [result, ...old].slice(0, 10))
        setStreet('showdown')
        setHeroWonShowdown(true)
        setHeroTurn(false)
        setMessage(`All opponents folded! You collect ${formatCredits(winPot)}`)
        playSound('win')
        return
      }

      const nextDeck = [...deck]
      if (street === 'preflop') {
        const flop = [nextDeck.shift()!, nextDeck.shift()!, nextDeck.shift()!]
        setDeck(nextDeck)
        setCommunity(flop)
        setStreet('flop')
        const nextBet = nextFloat(`poker:bet:flop:${Date.now()}`) > 0.55 ? Math.max(10, round2(nextPot * 0.2)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.5)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `Flop · Facing ${formatCredits(nextBet)}` : 'Flop · Checked to you')
        playSound('deal')
      } else if (street === 'flop') {
        const turnCard = nextDeck.shift()!
        setDeck(nextDeck)
        setCommunity([...community, turnCard])
        setStreet('turn')
        const nextBet = nextFloat(`poker:bet:turn:${Date.now()}`) > 0.55 ? Math.max(10, round2(nextPot * 0.25)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.5)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `Turn · Facing ${formatCredits(nextBet)}` : 'Turn · Check or Raise')
        playSound('deal')
      } else if (street === 'turn') {
        const riverCard = nextDeck.shift()!
        setDeck(nextDeck)
        setCommunity([...community, riverCard])
        setStreet('river')
        const nextBet = nextFloat(`poker:bet:river:${Date.now()}`) > 0.5 ? Math.max(10, round2(nextPot * 0.3)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.6)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `River · Facing ${formatCredits(nextBet)}` : 'River · Final Check or Raise')
        playSound('deal')
      } else {
        finishShowdown(community, updatedBots, nextPot, nextCommitted, false)
      }
    }, turboMode ? 80 : 320)
  }

  const handleSyncIcmFromTable = () => {
    const heroStack = Math.max(100, Math.min(2000, Math.round(balance)))
    const tableStacks = [heroStack, ...bots.map((b) => Math.max(50, Math.round(b.stack)))]
    setIcmStacks(tableStacks)
    setIcmPayouts([1950, 1050])
  }

  const dock = (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1.5">
        {(['Practice Ring', '6-Max SNG'] as const).map((item) => (
          <button
            type="button"
            key={item}
            disabled={roundActive}
            onClick={() => setMode(item)}
            className={`rounded-lg border py-2 text-xs font-bold transition ${
              mode === item
                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            } disabled:opacity-40`}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => handleAction('fold')}
          disabled={!heroTurn}
          className="rounded-lg border border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 py-2 text-xs font-extrabold text-[#ff8fa3] transition hover:bg-[var(--accent-danger)] hover:text-white disabled:opacity-35"
        >
          Fold
        </button>
        <button
          type="button"
          onClick={() => handleAction('check-call')}
          disabled={!heroTurn || (toCall > 0 && balance < toCall)}
          className="rounded-lg bg-[var(--accent-secondary)] py-2 text-xs font-extrabold text-white transition hover:brightness-110 disabled:opacity-35"
        >
          {toCall > 0 ? `Call ${formatCredits(toCall)}` : 'Check'}
        </button>
        <button
          type="button"
          onClick={() => handleAction('raise')}
          disabled={!heroTurn || balance < raiseAmount}
          className="col-span-2 rounded-lg bg-[var(--accent-primary)] py-2 text-xs font-black text-[var(--accent-primary-ink)] transition hover:brightness-110 disabled:opacity-35"
        >
          Raise {formatCredits(raiseAmount)}
        </button>
      </div>

      {/* Compact Coach Quick Summary inside Bet Dock when GTO Coach is ON */}
      {gtoEnabled && liveAdvice && roundActive && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-2.5 text-[11px]">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-extrabold text-[var(--accent-primary)]">
              <Brain className="h-3.5 w-3.5" />
              GTO · {liveAdvice.handCode} ({liveAdvice.position})
            </span>
            <span className="rounded bg-[var(--accent-gold)]/15 px-1.5 py-0.5 text-[10px] font-black uppercase text-[var(--accent-gold)]">
              {liveAdvice.recommendedAction}
            </span>
          </div>
          <FrequencyBar
            fold={liveAdvice.frequencies.fold}
            call={liveAdvice.frequencies.call}
            raise={liveAdvice.frequencies.raise}
            toCall={toCall}
            compact
          />
        </div>
      )}
    </div>
  )

  return (
    <GameWorkspace
      game="poker"
      onPlay={dealNewHand}
      results={results}
      betDockChildren={dock}
      activeRound={roundActive}
      supportsAuto={false}
      expectedMultiplier={expectedMult}
      turboMode={turboMode}
    >
      <div className="space-y-3">
        <div className="relative flex min-h-[480px] flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-[var(--border)] bg-[radial-gradient(ellipse_at_50%_32%,var(--bg-surface)_0%,var(--bg-canvas)_74%)] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_50px_rgba(0,0,0,0.45)] sm:p-5">
          {/* Top Status, Street Progress & GTO Coach Toggle Header */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/90 px-3.5 py-1 text-xs font-bold text-[var(--text-secondary)]">
                {message}
              </span>
              {gtoEnabled && lastGrade && (
                <span
                  className={`rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${gradeBadgeClass(lastGrade.grade)}`}
                >
                  Last: {lastGrade.grade}
                  {lastGrade.evLossBb > 0 ? ` (-${lastGrade.evLossBb} BB)` : ''}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setGtoEnabled((prev) => !prev)}
                aria-pressed={gtoEnabled}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold transition ${
                  gtoEnabled
                    ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] shadow-[0_0_12px_rgba(0,231,1,0.18)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)]/90 text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Brain className="h-3.5 w-3.5" />
                GTO Coach: {gtoEnabled ? 'ON' : 'OFF'}
              </button>

              <div className="flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/90 p-1 text-[10px] font-extrabold uppercase">
                {STREETS.map((s) => (
                  <span
                    key={s}
                    className={`rounded-full px-2.5 py-0.5 transition ${
                      street === s ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {s === 'preflop' ? 'Pre' : s}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* 5 Opponent Seats with Crisp Color-Coded Action Badges */}
          <div className="relative z-10 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
            {bots.map((bot, idx) => {
              const badgeText = bot.handName ?? bot.lastAction
              return (
                <div
                  key={bot.id}
                  className={`relative flex flex-col items-center rounded-2xl border p-2 text-center transition ${
                    bot.isWinner
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 shadow-[0_0_20px_rgba(255,206,0,0.28)]'
                      : bot.folded
                        ? 'border-[var(--border)]/40 bg-[var(--bg-panel)]/40 opacity-55'
                        : 'border-[var(--border)] bg-[var(--bg-panel)]/85'
                  }`}
                >
                  {dealerSeat === idx && (
                    <motion.span
                      layoutId="poker-dealer-button"
                      className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--accent-gold)] text-[10px] font-black text-[#171204] shadow-md"
                      title="Dealer Button"
                    >
                      D
                    </motion.span>
                  )}
                  <img
                    src={bot.avatar}
                    alt={`${bot.name} avatar`}
                    className="h-10 w-10 rounded-full border-2 border-[var(--border)] object-cover shadow-md"
                    draggable={false}
                  />
                  <p className="mt-1 text-xs font-extrabold text-[var(--text-primary)]">{bot.name}</p>
                  <AnimatePresence mode="wait">
                    <motion.span
                      key={badgeText}
                      initial={{ scale: 0.82, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${botActionBadgeTone(badgeText)}`}
                    >
                      {badgeText}
                    </motion.span>
                  </AnimatePresence>
                  {bot.cards.length > 0 && !bot.folded && (
                    <div className="mt-1.5">
                      <CardRow cards={bot.cards} hidden={street !== 'showdown'} size="sm" turbo={turboMode} />
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Center Board + Animated Street Pot Counter */}
          <div className="relative z-10 mx-auto w-full max-w-2xl rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/80 p-4 shadow-[inset_0_2px_18px_rgba(0,0,0,0.35)]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <motion.span
                key={pot}
                initial={{ scale: 1.15 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 320, damping: 18 }}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#ffce00]/45 bg-[#ffce00]/12 px-3 py-1 font-bold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                <span>Pot</span>
                <strong className="text-sm font-black text-[var(--accent-gold)] tabular-nums">
                  {formatCredits(pot)}
                </strong>
              </motion.span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 px-3 py-1 text-[11px] font-extrabold text-[var(--accent-primary)]">
                <Sparkles className="h-3 w-3" />
                {strengthBadge}
              </span>
            </div>

            <div className="flex min-h-[108px] items-center justify-center gap-2">
              {community.length > 0 ? (
                <CardRow cards={community} turbo={turboMode} />
              ) : (
                Array.from({ length: 5 }, (_, slot) => (
                  <div
                    key={slot}
                    className="grid h-[98px] w-[70px] place-items-center rounded-[9px] border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/55 text-[10px] font-bold text-[var(--text-muted)] sm:h-[108px] sm:w-[76px]"
                  >
                    {slot < 3 ? 'FLOP' : slot === 3 ? 'TURN' : 'RIVER'}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Hero Seat */}
          <div className="relative z-10 flex flex-col items-center">
            <div
              className={`relative flex items-center gap-4 rounded-2xl border px-5 py-2.5 transition ${
                heroWonShowdown
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 shadow-[0_0_24px_rgba(0,231,1,0.28)]'
                  : heroTurn
                    ? 'border-[var(--accent-gold)] bg-[var(--bg-panel)]/95 shadow-[0_0_22px_rgba(255,206,0,0.2)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)]/85'
              }`}
            >
              {dealerSeat === 5 && (
                <motion.span
                  layoutId="poker-dealer-button"
                  className="absolute -right-2 -top-2 grid h-6 w-6 place-items-center rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--accent-gold)] text-[10px] font-black text-[#171204] shadow-md"
                  title="Dealer Button"
                >
                  D
                </motion.span>
              )}
              <div className="text-left">
                <div className="flex items-center gap-1.5">
                  <p className="text-xs font-black text-[var(--text-primary)]">You (Hero)</p>
                  <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--accent-gold)]">
                    {heroPosition}
                  </span>
                </div>
                <p className="text-[11px] font-bold text-[var(--accent-primary)]">{strengthBadge}</p>
                {heroCommitted > 0 && (
                  <p className="text-[10px] text-[var(--text-muted)] tabular-nums">In pot: {formatCredits(heroCommitted)}</p>
                )}
              </div>
              {hero.length > 0 ? (
                <CardRow cards={hero} turbo={turboMode} />
              ) : (
                <div className="flex gap-1.5">
                  {[0, 1].map((i) => (
                    <div
                      key={i}
                      className="h-[98px] w-[70px] rounded-[9px] border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/55 sm:h-[108px] sm:w-[76px]"
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Raise Sizing & Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleAction('fold')}
              disabled={!heroTurn}
              className="rounded-xl border border-[var(--accent-danger)]/60 bg-[var(--accent-danger)]/15 px-4 py-2 text-xs font-extrabold text-[#ff8fa3] transition hover:bg-[var(--accent-danger)] hover:text-white disabled:opacity-35"
            >
              Fold
            </button>
            <button
              type="button"
              onClick={() => handleAction('check-call')}
              disabled={!heroTurn || (toCall > 0 && balance < toCall)}
              className="rounded-xl bg-[var(--accent-secondary)] px-4 py-2 text-xs font-extrabold text-white transition hover:brightness-110 disabled:opacity-35"
            >
              {toCall > 0 ? `Call ${formatCredits(toCall)}` : 'Check'}
            </button>
            <button
              type="button"
              onClick={() => handleAction('raise')}
              disabled={!heroTurn || balance < raiseAmount}
              className="rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-black text-[var(--accent-primary-ink)] transition hover:brightness-110 disabled:opacity-35"
            >
              Raise {formatCredits(raiseAmount)}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="range"
              aria-label="Raise amount"
              min={Math.max(10, toCall || 10)}
              max={Math.max(50, Math.min(balance || 500, Math.max(pot * 2, 200)))}
              step={5}
              value={raiseAmount}
              onChange={(e) => setRaiseAmount(Number(e.target.value))}
              disabled={!heroTurn}
              className="w-28 accent-[var(--accent-primary)] sm:w-32"
            />
            {[
              { label: '½ Pot', val: Math.max(10, Math.round(pot / 2)) },
              { label: 'Pot', val: Math.max(20, Math.round(pot)) },
              { label: '2× Pot', val: Math.max(40, Math.round(pot * 2)) },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={!heroTurn}
                onClick={() => setRaiseAmount(Math.min(Math.max(10, balance), preset.val))}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Integrated Pro GTO Solver Dock */}
        <AnimatePresence initial={false}>
          {gtoEnabled && (
            <motion.section
              aria-label="Poker GTO Solver Suite"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_14px_34px_rgba(0,0,0,0.32)]"
            >
              {/* Solver Suite Tab Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-canvas)]/65 px-3 py-2.5 sm:px-4">
                <div className="flex items-center gap-2">
                  <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]">
                    <Brain className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-xs font-black uppercase tracking-wider text-[var(--text-primary)]">
                      GTO Solver Suite
                    </h2>
                    <p className="text-[10px] text-[var(--text-muted)]">
                      6-Max Equilibrium · Exploit Engine · ICM Study Aid
                    </p>
                  </div>
                </div>

                <div role="tablist" aria-label="GTO Solver Tabs" className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'coach', label: 'Live Coach', icon: Activity },
                      { id: 'matrix', label: '13×13 Matrix', icon: Grid3X3 },
                      {
                        id: 'grader',
                        label: `Grader${sessionGrades.totalDecisions > 0 ? ` (${Math.round(sessionGrades.accuracyPct)}%)` : ''}`,
                        icon: History,
                      },
                      { id: 'icm', label: 'ICM Calc', icon: Calculator },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon
                    const active = gtoTab === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setGtoTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                          active
                            ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                            : 'border-transparent bg-[var(--bg-panel)]/70 text-[var(--text-secondary)] hover:border-[var(--border)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {tab.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* TAB 1: LIVE COACH */}
              {gtoTab === 'coach' && (
                <div className="space-y-4 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-[var(--accent-primary)] px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[var(--accent-primary-ink)]">
                        {street === 'idle' ? 'STANDBY' : street.toUpperCase()}
                      </span>
                      {heroHandCode && (
                        <span className="rounded-md border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/12 px-2 py-0.5 text-[11px] font-black text-[var(--accent-gold)]">
                          {heroHandCode} · {heroPosition}
                        </span>
                      )}
                      {liveAdvice?.texture?.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-secondary)]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>

                    {/* Exploit Mode Selector */}
                    <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
                      {EXPLOIT_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setExploitMode(m.id)}
                          title={m.description}
                          className={`rounded-lg px-2.5 py-1 text-[10px] font-extrabold transition ${
                            exploitMode === m.id
                              ? 'bg-[var(--accent-secondary)] text-white shadow-sm'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {m.shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  {liveAdvice ? (
                    <div className="space-y-4">
                      {/* Recommended Move Highlight + Stacked Bar */}
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3.5">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                              Recommended Solver Line
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2">
                              <span className="text-base font-black uppercase text-[var(--accent-primary)]">
                                {liveAdvice.recommendedAction}
                              </span>
                              <span className="rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] font-bold text-[var(--text-primary)]">
                                {liveAdvice.sizingAdvice}
                              </span>
                            </div>
                          </div>
                          <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-secondary)]">
                            Bucket: <strong className="uppercase text-[var(--text-primary)]">{liveAdvice.handBucket}</strong>
                          </span>
                        </div>

                        <FrequencyBar
                          fold={liveAdvice.frequencies.fold}
                          call={liveAdvice.frequencies.call}
                          raise={liveAdvice.frequencies.raise}
                          toCall={street === 'showdown' ? 0 : toCall}
                        />
                      </div>

                      {/* 4 Quantitative KPI Cards */}
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-3">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            Hero Equity
                          </p>
                          <p className="mt-1 text-lg font-black text-[var(--accent-primary)] tabular-nums">
                            {round2(liveAdvice.equity.equity * 100)}%
                          </p>
                          <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                            Win {liveAdvice.equity.winPct}% · Tie {liveAdvice.equity.tiePct}% ({liveAdvice.equity.samples} sims)
                          </p>
                        </div>

                        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-3">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            Pot Odds
                          </p>
                          <p className="mt-1 text-lg font-black text-[#7cc4ff] tabular-nums">
                            {liveAdvice.potOddsPct}%
                          </p>
                          <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                            MDF {Math.round(liveAdvice.mdf * 100)}% · {toCall > 0 ? `Call ${formatCredits(toCall)}` : 'Free Check'}
                          </p>
                        </div>

                        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-3">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            SPR
                          </p>
                          <p className="mt-1 text-lg font-black text-[var(--accent-gold)] tabular-nums">
                            {liveAdvice.spr}
                          </p>
                          <p className="text-[10px] text-[var(--text-muted)]">
                            {liveAdvice.spr <= 3 ? 'Low SPR (Commit Zone)' : liveAdvice.spr <= 8 ? 'Medium SPR' : 'Deep Stack Play'}
                          </p>
                        </div>

                        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-3">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            Est. EV Edge
                          </p>
                          <p
                            className={`mt-1 text-lg font-black tabular-nums ${
                              liveAdvice.evDeltaBb >= 0 ? 'text-[var(--accent-primary)]' : 'text-[#ff8fa3]'
                            }`}
                          >
                            {liveAdvice.evDeltaBb >= 0 ? '+' : ''}
                            {liveAdvice.evDeltaBb} BB
                          </p>
                          <p className="text-[10px] text-[var(--text-muted)]">
                            Mode: {EXPLOIT_MODES.find((m) => m.id === exploitMode)?.shortLabel}
                          </p>
                        </div>
                      </div>

                      {/* Strategic Rationale */}
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/60 p-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                        <p className="font-semibold text-[var(--text-primary)]">{liveAdvice.rationale}</p>
                        {lastGrade && (
                          <div className="mt-2 flex items-center gap-2 border-t border-[var(--border)]/70 pt-2 text-[11px]">
                            <span className={`rounded border px-1.5 py-0.5 font-black uppercase ${gradeBadgeClass(lastGrade.grade)}`}>
                              {lastGrade.grade}
                            </span>
                            <span>{lastGrade.summary}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/50 p-6 text-center">
                      <p className="text-xs font-bold text-[var(--text-primary)]">
                        Deal a 6-Max Hold’em hand to stream live GTO frequencies, deterministic Monte Carlo equity, and pot-odds guidance.
                      </p>
                      <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                        You can also explore the 13×13 Preflop Range Matrix or run ICM Tournament Equity scenarios right now.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: 13x13 RANGE MATRIX */}
              {gtoTab === 'matrix' && (
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {POKER_POSITIONS.map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => setMatrixPosition(pos)}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-black transition ${
                            matrixPosition === pos
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/18 text-[var(--accent-primary)]'
                              : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {pos}
                        </button>
                      ))}
                      {heroHandCode && (
                        <button
                          type="button"
                          onClick={() => {
                            setMatrixPosition(heroPosition)
                            setInspectedHand(heroHandCode)
                          }}
                          className="ml-1 rounded-lg border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/12 px-2.5 py-1 text-[10px] font-extrabold text-[var(--accent-gold)] hover:bg-[var(--accent-gold)]/20"
                        >
                          Sync Hero ({heroPosition} · {heroHandCode})
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {availableMatrixScenarios.map((sc) => (
                        <button
                          key={sc}
                          type="button"
                          onClick={() => setMatrixScenario(sc)}
                          className={`rounded-lg border px-2.5 py-1 text-[10px] font-extrabold transition ${
                            resolvedMatrixScenario === sc
                              ? 'border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/20 text-[#7cc4ff]'
                              : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {formatScenarioLabel(sc)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Range Summary Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-3 py-2 text-[11px] font-bold tabular-nums">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-[var(--text-primary)]">
                        VPIP: <strong className="text-[var(--accent-gold)]">{rangeMatrix.summary.vpipPct}%</strong>
                      </span>
                      <span className="text-[#00e701]">Raise {rangeMatrix.summary.raisePct}%</span>
                      <span className="text-[#7cc4ff]">Call {rangeMatrix.summary.callPct}%</span>
                      <span className="text-[var(--text-muted)]">Fold {rangeMatrix.summary.foldPct}%</span>
                    </div>
                    <span className="text-[10px] uppercase text-[var(--text-muted)]">
                      Size: {rangeMatrix.sizeLabel} · Mode: {exploitMode}
                    </span>
                  </div>

                  <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_240px]">
                    {/* 13x13 Interactive Grid */}
                    <div className="overflow-x-auto">
                      <div className="grid min-w-[390px] grid-cols-[repeat(13,minmax(0,1fr))] gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1.5">
                        {rangeMatrix.cells.map((cell) => {
                          const isHeroCell = heroHandCode === cell.hand
                          const isSelected = inspectedCell.hand === cell.hand
                          const raisePct = Math.round(cell.raise * 100)
                          const callPct = Math.round(cell.call * 100)
                          const bgStyle =
                            raisePct + callPct === 0
                              ? undefined
                              : {
                                  backgroundImage: `linear-gradient(90deg, rgba(0,231,1,0.72) 0% ${raisePct}%, rgba(20,117,225,0.78) ${raisePct}% ${raisePct + callPct}%, rgba(30,41,59,0.55) ${raisePct + callPct}% 100%)`,
                                }
                          return (
                            <button
                              key={cell.hand}
                              type="button"
                              onMouseEnter={() => setInspectedHand(cell.hand)}
                              onClick={() => setInspectedHand(cell.hand)}
                              style={bgStyle}
                              title={`${cell.hand}: Raise ${raisePct}% / Call ${callPct}% / Fold ${Math.round(cell.fold * 100)}%`}
                              className={`relative flex aspect-square items-center justify-center rounded-[4px] text-[9px] font-black leading-none transition sm:text-[10px] ${
                                raisePct + callPct === 0
                                  ? 'bg-[#132230] text-[var(--text-muted)]/75'
                                  : 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]'
                              } ${
                                isHeroCell
                                  ? 'z-10 ring-2 ring-[var(--accent-gold)] ring-offset-1 ring-offset-[var(--bg-canvas)]'
                                  : isSelected
                                    ? 'z-10 ring-1 ring-white'
                                    : 'hover:brightness-110'
                              }`}
                            >
                              {cell.hand}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Cell Inspector Panel */}
                    <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3.5">
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                              Cell Inspector
                            </p>
                            <p className="text-xl font-black text-[var(--text-primary)]">{inspectedCell.hand}</p>
                          </div>
                          <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[10px] font-bold text-[var(--text-secondary)]">
                            {inspectedCell.combos} combos
                          </span>
                        </div>

                        {heroHandCode === inspectedCell.hand && (
                          <div className="rounded-lg border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/12 px-2.5 py-1 text-[10px] font-black text-[var(--accent-gold)]">
                            Current Hero Dealt Hand
                          </div>
                        )}

                        <FrequencyBar
                          fold={inspectedCell.fold}
                          call={inspectedCell.call}
                          raise={inspectedCell.raise}
                          toCall={resolvedMatrixScenario === 'rfi' ? 0 : 1}
                        />

                        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/70 p-2.5 text-[11px] text-[var(--text-secondary)]">
                          <p className="font-bold text-[var(--text-primary)]">
                            Dominant: <span className="uppercase">{inspectedCell.dominant}</span>
                          </p>
                          <p className="mt-1 text-[10px] leading-relaxed text-[var(--text-muted)]">
                            {rangeMatrix.notes || `${matrixPosition} ${formatScenarioLabel(resolvedMatrixScenario)} 100 BB GTO baseline.`}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1 border-t border-[var(--border)]/60 pt-2.5">
                        {EXPLOIT_MODES.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setExploitMode(m.id)}
                            className={`rounded-md px-2 py-1 text-[10px] font-bold transition ${
                              exploitMode === m.id
                                ? 'bg-[var(--accent-secondary)] text-white'
                                : 'bg-[var(--bg-panel)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {m.shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: GRADER & HAND REPLAY */}
              {gtoTab === 'grader' && (
                <div className="space-y-4 p-4">
                  {/* Session Accuracy Overview */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3 sm:col-span-2">
                      <div className="flex items-center justify-between">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          Session GTO Accuracy
                        </p>
                        <Award className="h-4 w-4 text-[var(--accent-gold)]" />
                      </div>
                      <p className="mt-1 text-2xl font-black text-[var(--accent-primary)] tabular-nums">
                        {sessionGrades.accuracyPct}%
                      </p>
                      <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                        {sessionGrades.totalDecisions} graded decisions · Est. EV Loss -{sessionGrades.totalEvLossBb} BB
                      </p>
                    </div>

                    {(
                      [
                        { tier: 'Optimal', label: 'Optimal' },
                        { tier: 'Acceptable', label: 'Acceptable' },
                        { tier: 'Blunder', label: 'Blunder' },
                      ] as const
                    ).map((item) => (
                      <div
                        key={item.tier}
                        className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3"
                      >
                        <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-black uppercase ${gradeBadgeClass(item.tier)}`}>
                          {item.label}
                        </span>
                        <p className="mt-1.5 text-xl font-black text-[var(--text-primary)] tabular-nums">
                          {sessionGrades.counts[item.tier]}
                        </p>
                        {item.tier === 'Acceptable' && sessionGrades.counts.Inaccuracy > 0 && (
                          <p className="text-[10px] text-[#ffce00]">
                            +{sessionGrades.counts.Inaccuracy} Inaccuracy
                          </p>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Hand History List + Step-by-Step Replay */}
                  <div className="grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
                    <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-2.5">
                      <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Recorded Hands ({handHistory.length})
                      </p>
                      {handHistory.length === 0 ? (
                        <p className="p-3 text-center text-[11px] text-[var(--text-muted)]">
                          Finish a hand to unlock step-by-step GTO replay.
                        </p>
                      ) : (
                        <div className="max-h-[280px] space-y-1.5 overflow-y-auto pr-0.5">
                          {handHistory.map((rec) => {
                            const active = selectedHistoryRecord?.id === rec.id
                            return (
                              <button
                                key={rec.id}
                                type="button"
                                onClick={() => setSelectedHistoryId(rec.id)}
                                className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left transition ${
                                  active
                                    ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/12'
                                    : 'border-[var(--border)] bg-[var(--bg-panel)]/70 hover:border-[var(--text-muted)]'
                                }`}
                              >
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-black text-[var(--text-primary)]">
                                      #{rec.handNumber} · {rec.heroHandCode}
                                    </span>
                                    <span className="rounded bg-[var(--bg-canvas)] px-1 text-[9px] font-bold text-[var(--accent-gold)]">
                                      {rec.position}
                                    </span>
                                  </div>
                                  <p
                                    className={`text-[10px] font-bold tabular-nums ${
                                      rec.heroNet >= 0 ? 'text-[#00e701]' : 'text-[#ff8fa3]'
                                    }`}
                                  >
                                    {rec.heroNet >= 0 ? '+' : ''}
                                    {formatCredits(rec.heroNet)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1">
                                  <span className="text-[11px] font-black text-[var(--text-primary)] tabular-nums">
                                    {Math.round(rec.averageAccuracy)}%
                                  </span>
                                  <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                                </div>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {/* Replay Detail Pane */}
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-3.5">
                      {selectedHistoryRecord ? (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-black text-[var(--text-primary)]">
                                Hand #{selectedHistoryRecord.handNumber} ({selectedHistoryRecord.position})
                              </span>
                              <div className="flex items-center gap-1">
                                {selectedHistoryRecord.heroCards.map((c) => {
                                  const b = formatCodeBadge(c)
                                  return (
                                    <span
                                      key={c}
                                      className={`rounded bg-white px-1.5 py-0.5 text-[10px] font-black ${
                                        b.isRed ? 'text-[#dc2626]' : 'text-[#0f172a]'
                                      }`}
                                    >
                                      {b.text}
                                    </span>
                                  )
                                })}
                              </div>
                              {selectedHistoryRecord.finalBoard.length > 0 && (
                                <div className="flex items-center gap-1 border-l border-[var(--border)] pl-2">
                                  {selectedHistoryRecord.finalBoard.map((c) => {
                                    const b = formatCodeBadge(c)
                                    return (
                                      <span
                                        key={c}
                                        className={`rounded bg-white/95 px-1.5 py-0.5 text-[10px] font-black ${
                                          b.isRed ? 'text-[#dc2626]' : 'text-[#0f172a]'
                                        }`}
                                      >
                                        {b.text}
                                      </span>
                                    )
                                  })}
                                </div>
                              )}
                            </div>
                            <span className="text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                              Accuracy <strong className="text-[var(--accent-primary)]">{selectedHistoryRecord.averageAccuracy}%</strong> · EV Loss -{selectedHistoryRecord.totalEvLossBb} BB
                            </span>
                          </div>

                          <div className="space-y-2">
                            {selectedHistoryRecord.decisions.map((step, idx) => (
                              <div
                                key={`${step.street}-${idx}`}
                                className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/85 p-2.5 text-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-black uppercase text-[var(--text-secondary)]">
                                      {step.street}
                                    </span>
                                    <span className="font-extrabold text-[var(--text-primary)]">
                                      You chose <span className="uppercase text-[var(--accent-gold)]">{step.action}</span>
                                    </span>
                                    <span className="text-[11px] text-[var(--text-muted)]">
                                      (Solver: {step.recommendedAction.toUpperCase()})
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className={`rounded border px-2 py-0.5 text-[10px] font-black uppercase ${gradeBadgeClass(step.grade)}`}>
                                      {step.grade}
                                    </span>
                                    {step.evLossBb > 0 && (
                                      <span className="text-[10px] font-bold text-[#ff8fa3] tabular-nums">
                                        -{step.evLossBb} BB
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="mt-2">
                                  <FrequencyBar
                                    fold={step.frequencies.fold}
                                    call={step.frequencies.call}
                                    raise={step.frequencies.raise}
                                    toCall={step.toCall}
                                    compact
                                  />
                                </div>
                                <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">{step.rationale}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="grid min-h-[160px] place-items-center text-center text-xs text-[var(--text-muted)]">
                          Play any hand and make street decisions to inspect your GTO grade & EV breakdown here.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: ICM TOURNAMENT EQUITY CALCULATOR */}
              {gtoTab === 'icm' && (
                <div className="space-y-4 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ICM_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setIcmStacks([...preset.stacks])
                            setIcmPayouts([...preset.payouts])
                          }}
                          className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px] font-extrabold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                        >
                          {preset.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={handleSyncIcmFromTable}
                        className="rounded-lg border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/12 px-2.5 py-1.5 text-[11px] font-extrabold text-[var(--accent-gold)] hover:bg-[var(--accent-gold)]/20"
                      >
                        Sync Table Stacks
                      </button>
                    </div>

                    <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
                      <span className="text-[var(--text-muted)]">
                        Total Chips: <strong className="text-[var(--text-primary)]">{icmResult.totalChips}</strong>
                      </span>
                      <span className="text-[var(--text-muted)]">
                        Prize Pool: <strong className="text-[var(--accent-gold)]">{formatCredits(icmResult.totalPrizePool)}</strong>
                      </span>
                    </div>
                  </div>

                  {/* Payout Structure Editor */}
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Practice GC Prize Payouts
                      </p>
                      <button
                        type="button"
                        disabled={icmPayouts.length >= icmStacks.length}
                        onClick={() => setIcmPayouts((prev) => [...prev, 250])}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[10px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
                      >
                        <Plus className="h-3 w-3" />
                        Add Place
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {icmPayouts.map((pay, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5"
                        >
                          <span className="text-[10px] font-black text-[var(--accent-gold)]">#{idx + 1}</span>
                          <input
                            type="number"
                            aria-label={`Place ${idx + 1} GC payout`}
                            min={0}
                            step={50}
                            value={pay}
                            onChange={(e) => {
                              const next = [...icmPayouts]
                              next[idx] = Math.max(0, Number(e.target.value) || 0)
                              setIcmPayouts(next)
                            }}
                            className="w-20 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-xs font-bold text-[var(--text-primary)] tabular-nums focus:outline-none"
                          />
                          <span className="text-[10px] font-bold text-[var(--text-muted)]">GC</span>
                          {icmPayouts.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Remove place ${idx + 1}`}
                              onClick={() => setIcmPayouts((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-[var(--text-muted)] hover:text-[#ff8fa3]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Player Stacks & Live Malmuth-Harville Equity Table */}
                  <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                          <th className="px-3 py-2">Player</th>
                          <th className="px-3 py-2">Stack (Chips)</th>
                          <th className="px-3 py-2">Chip %</th>
                          <th className="px-3 py-2">ICM %</th>
                          <th className="px-3 py-2">GC Prize Equity</th>
                          <th className="px-3 py-2">ICM vs Chip-EV</th>
                          <th className="px-3 py-2 text-right">
                            <button
                              type="button"
                              disabled={icmStacks.length >= 9}
                              onClick={() => setIcmStacks((prev) => [...prev, 500])}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 px-2 py-0.5 text-[10px] font-black text-[var(--accent-primary)] disabled:opacity-35"
                            >
                              <Plus className="h-3 w-3" />
                              Player
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]/50 tabular-nums">
                        {icmResult.players.map((p, idx) => (
                          <tr key={idx} className="hover:bg-[var(--bg-panel)]/45">
                            <td className="px-3 py-2 font-extrabold text-[var(--text-primary)]">
                              {idx === 0 ? 'You (Hero)' : `Seat ${idx + 1}`}
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="number"
                                aria-label={`Player ${idx + 1} stack`}
                                min={0}
                                step={100}
                                value={icmStacks[idx]}
                                onChange={(e) => {
                                  const next = [...icmStacks]
                                  next[idx] = Math.max(0, Number(e.target.value) || 0)
                                  setIcmStacks(next)
                                }}
                                className="w-24 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-xs font-bold text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                              />
                            </td>
                            <td className="px-3 py-2 font-semibold text-[var(--text-secondary)]">
                              {p.chipPct.toFixed(2)}%
                            </td>
                            <td className="px-3 py-2 font-black text-[var(--accent-primary)]">
                              {p.icmPct.toFixed(2)}%
                            </td>
                            <td className="px-3 py-2 font-black text-[var(--accent-gold)]">
                              {formatCredits(p.icmEquity)}
                            </td>
                            <td
                              className={`px-3 py-2 font-bold ${
                                p.icmDiff >= 0 ? 'text-[#00e701]' : 'text-[#ff8fa3]'
                              }`}
                            >
                              {p.icmDiff >= 0 ? '+' : ''}
                              {formatCredits(p.icmDiff)} ({p.icmDiffPct >= 0 ? '+' : ''}
                              {p.icmDiffPct.toFixed(2)}%)
                            </td>
                            <td className="px-3 py-2 text-right">
                              {icmStacks.length > 2 && (
                                <button
                                  type="button"
                                  aria-label={`Remove player ${idx + 1}`}
                                  onClick={() => {
                                    setIcmStacks((prev) => prev.filter((_, i) => i !== idx))
                                    setIcmPayouts((prev) => prev.slice(0, Math.max(1, icmStacks.length - 1)))
                                  }}
                                  className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-panel)] hover:text-[#ff8fa3]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </motion.section>
          )}
        </AnimatePresence>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default PokerGame
