import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Crown,
  Flame,
  Gauge,
  Play,
  RotateCcw,
  Search,
  Shield,
  Shuffle,
  Skull,
  Sparkles,
  Swords,
  Trophy,
  User,
  Users,
  Zap,
} from 'lucide-react'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { nextInt, nextRoll } from '../../core/rng'
import type { BetResult, GameSlug } from '../../core/types'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import {
  chooseBookSpecialSymbol,
  spinSlot,
  type RoamingWild,
  type SlotEvaluation,
} from '../../engines/slot/slotMath'
import {
  getSlotTemplate,
  slotTemplates,
  type SlotSymbolDefinition,
  type SlotTemplate,
  type SlotTemplateId,
} from '../../engines/slot/slotTemplates'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'

type BattleFormat = '1v1' | '1v1v1' | '2v2'
type BattleSpeed = 'normal' | 'turbo' | 'instant'
type BuyTierId = 'standard' | 'super'
type BattlePhase = 'setup' | 'running' | 'settled'

interface SeatSpinRecord {
  spinNumber: number
  payout: number
  multiplier: number
  headline: string | null
}

interface SeatPersistentState {
  persistentMultiplier: number
  multiplierSpots?: Record<string, number>
  globalOrbMultiplier?: number
  trailStep?: number
  roamingWilds?: RoamingWild[]
  bookSpecialSymbolId?: string
  stickyWildReels: number[]
}

interface BattleSeat {
  id: string
  name: string
  tag: string
  team: 'alpha' | 'bravo'
  role: 'you' | 'ally' | 'rival'
  accent: string
  totalPayout: number
  lastSpinPayout: number
  lastSpinMultiplier: number
  lastGrid: string[][] | null
  lastWinningCells: Array<[number, number]>
  lastEventHeadline: string | null
  activeMultBadge: number
  spinRecords: SeatSpinRecord[]
  isWinner: boolean
  isTied: boolean
}

interface BattleHistoryEntry {
  id: string
  slotId: SlotTemplateId
  slotTitle: string
  format: BattleFormat
  crazyMode: boolean
  buyIn: number
  combinedPot: number
  playerPayout: number
  playerWon: boolean
  isTie: boolean
  winnerLabel: string
  createdAt: number
}

const GAME_SLUG = 'bonus-battles' as GameSlug
const TOTAL_BONUS_SPINS = 10
const SLOT_TEMPLATE_LIST: readonly SlotTemplate[] = Object.values(slotTemplates)

const FORMAT_SPECS: ReadonlyArray<{
  id: BattleFormat
  label: string
  seats: number
  desc: string
}> = [
  { id: '1v1', label: '1v1', seats: 2, desc: '2-Seat Head-to-Head' },
  { id: '1v1v1', label: '1v1v1', seats: 3, desc: '3-Way Free-For-All' },
  { id: '2v2', label: '2v2 Team', seats: 4, desc: 'You + Ally vs 2 Rivals' },
]

const BUY_TIER_SPECS: ReadonlyArray<{
  id: BuyTierId
  label: string
  shortLabel: string
  costMult: number
  startMult: number
  badge: string
  desc: string
}> = [
  {
    id: 'standard',
    label: 'Standard Bonus Buy',
    shortLabel: '100× Standard',
    costMult: 100,
    startMult: 1,
    badge: '100× BUY',
    desc: '10 synchronized Free Spins on the selected slot engine',
  },
  {
    id: 'super',
    label: 'Super Bonus Buy',
    shortLabel: '200× Super',
    costMult: 200,
    startMult: 2,
    badge: '200× SUPER',
    desc: '10 Super Free Spins starting at 2× boosted feature modifiers',
  },
]

const SPEED_SPECS: ReadonlyArray<{ id: BattleSpeed; label: string; delayMs: number }> = [
  { id: 'normal', label: 'Normal', delayMs: 680 },
  { id: 'turbo', label: 'Turbo', delayMs: 260 },
  { id: 'instant', label: 'Instant', delayMs: 24 },
]

const BOT_ROSTER = [
  { id: 'bot-kestrel', name: 'KestrelBot', tag: 'BOT-01', accent: '#38bdf8' },
  { id: 'bot-valkyrie', name: 'Valkyrie', tag: 'BOT-02', accent: '#fb7185' },
  { id: 'bot-spectre', name: 'SpectreAI', tag: 'BOT-03', accent: '#f59e0b' },
] as const

const ALLY_PROFILE = {
  id: 'bot-ally',
  name: 'NovaAlly',
  tag: 'ALLY',
  accent: '#34d399',
} as const

function buildInitialSeats(format: BattleFormat): BattleSeat[] {
  const baseSeat = (
    id: string,
    name: string,
    tag: string,
    team: 'alpha' | 'bravo',
    role: 'you' | 'ally' | 'rival',
    accent: string,
  ): BattleSeat => ({
    id,
    name,
    tag,
    team,
    role,
    accent,
    totalPayout: 0,
    lastSpinPayout: 0,
    lastSpinMultiplier: 0,
    lastGrid: null,
    lastWinningCells: [],
    lastEventHeadline: null,
    activeMultBadge: 1,
    spinRecords: [],
    isWinner: false,
    isTied: false,
  })

  if (format === '2v2') {
    return [
      baseSeat('player', 'You', 'CAPTAIN', 'alpha', 'you', '#00e701'),
      baseSeat(ALLY_PROFILE.id, ALLY_PROFILE.name, ALLY_PROFILE.tag, 'alpha', 'ally', ALLY_PROFILE.accent),
      baseSeat(BOT_ROSTER[1].id, BOT_ROSTER[1].name, 'RIVAL-1', 'bravo', 'rival', BOT_ROSTER[1].accent),
      baseSeat(BOT_ROSTER[2].id, BOT_ROSTER[2].name, 'RIVAL-2', 'bravo', 'rival', BOT_ROSTER[2].accent),
    ]
  }

  const seats: BattleSeat[] = [baseSeat('player', 'You', 'PLAYER', 'alpha', 'you', '#00e701')]
  const rivalCount = format === '1v1v1' ? 2 : 1
  for (let i = 0; i < rivalCount; i += 1) {
    const bot = BOT_ROSTER[i]
    seats.push(baseSeat(bot.id, bot.name, bot.tag, 'bravo', 'rival', bot.accent))
  }
  return seats
}

function hexFromNumber(num: number): string {
  return `#${Math.max(0, num & 0xffffff).toString(16).padStart(6, '0')}`
}

function getQuickBaseStakes(balance: number, buyCostMult: number): number[] {
  const maxBase = Math.max(0.1, balance / Math.max(1, buyCostMult))
  if (maxBase >= 1000) return [1, 5, 25, 100, 250]
  if (maxBase >= 100) return [0.5, 1, 5, 10, 50]
  if (maxBase >= 20) return [0.2, 0.5, 1, 5, 10]
  return [0.1, 0.25, 0.5, 1, 2]
}

function compactGc(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  if (Math.abs(safe) >= 1_000_000) return `${(safe / 1_000_000).toFixed(2)}M GC`
  if (Math.abs(safe) >= 100_000) return `${(safe / 1_000).toFixed(1)}K GC`
  return formatCredits(safe)
}

function determineLeaders(
  seats: readonly BattleSeat[],
  format: BattleFormat,
  crazyMode: boolean,
): {
  leaderSeatIds: Set<string>
  winningTeam: 'alpha' | 'bravo' | 'tie' | null
  alphaTotal: number
  bravoTotal: number
} {
  const hasAnySpin = seats.some((s) => s.spinRecords.length > 0)
  const alphaTotal = round2(
    seats.filter((s) => s.team === 'alpha').reduce((sum, s) => sum + s.totalPayout, 0),
  )
  const bravoTotal = round2(
    seats.filter((s) => s.team === 'bravo').reduce((sum, s) => sum + s.totalPayout, 0),
  )

  if (!hasAnySpin) {
    return { leaderSeatIds: new Set(), winningTeam: null, alphaTotal, bravoTotal }
  }

  if (format === '2v2') {
    if (Math.abs(alphaTotal - bravoTotal) < 0.005) {
      return {
        leaderSeatIds: new Set(seats.map((s) => s.id)),
        winningTeam: 'tie',
        alphaTotal,
        bravoTotal,
      }
    }
    const alphaWins = crazyMode ? alphaTotal < bravoTotal : alphaTotal > bravoTotal
    const winTeam = alphaWins ? 'alpha' : 'bravo'
    return {
      leaderSeatIds: new Set(seats.filter((s) => s.team === winTeam).map((s) => s.id)),
      winningTeam: winTeam,
      alphaTotal,
      bravoTotal,
    }
  }

  const totals = seats.map((s) => s.totalPayout)
  const targetVal = crazyMode ? Math.min(...totals) : Math.max(...totals)
  const leaders = seats.filter((s) => Math.abs(s.totalPayout - targetVal) < 0.005)
  return {
    leaderSeatIds: new Set(leaders.map((s) => s.id)),
    winningTeam: null,
    alphaTotal,
    bravoTotal,
  }
}

function MiniReelCell({
  symbol,
  isWinning,
  accentHex,
}: {
  symbol: SlotSymbolDefinition | undefined
  isWinning: boolean
  accentHex: string
}) {
  const [imgErr, setImgErr] = useState(false)
  const symColor = symbol ? hexFromNumber(symbol.color) : '#94a3b8'
  const showImage = Boolean(symbol && !symbol.proceduralRank && !imgErr)

  return (
    <div
      className={`relative flex aspect-square items-center justify-center overflow-hidden rounded-md border transition-transform duration-150 ${
        isWinning ? 'z-10 scale-[1.06]' : ''
      }`}
      style={{
        borderColor: isWinning ? '#facc15' : 'rgba(148,163,184,0.16)',
        background: isWinning
          ? `radial-gradient(circle, ${accentHex}45 0%, rgba(15,23,42,0.92) 85%)`
          : 'rgba(8,14,24,0.86)',
        boxShadow: isWinning ? '0 0 12px rgba(250,204,21,0.55)' : undefined,
      }}
    >
      {showImage && symbol ? (
        <img
          src={symbol.asset}
          alt={symbol.label}
          onError={() => setImgErr(true)}
          draggable={false}
          className="h-[84%] w-[84%] object-contain select-none"
        />
      ) : (
        <span
          className="text-[10px] font-black tracking-tight"
          style={{ color: symColor }}
        >
          {symbol?.label?.slice(0, 4) ?? '•'}
        </span>
      )}
      {symbol && (symbol.kind === 'wild' || symbol.kind === 'scatter') && (
        <span
          className="absolute inset-x-0 bottom-0 bg-black/75 text-center text-[7px] font-black uppercase leading-tight tracking-wider"
          style={{ color: symbol.kind === 'wild' ? '#fde047' : '#38bdf8' }}
        >
          {symbol.kind === 'wild' ? 'W' : 'SC'}
        </span>
      )}
    </div>
  )
}

export function BonusBattlesGame() {
  const balance = useWalletStore((s) => s.balance)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)

  const [selectedSlotId, setSelectedSlotId] = useState<SlotTemplateId>('gates-ascent')
  const [slotPickerOpen, setSlotPickerOpen] = useState(false)
  const [slotSearch, setSlotSearch] = useState('')
  const [baseStake, setBaseStake] = useState<number>(1)
  const [buyTier, setBuyTier] = useState<BuyTierId>('standard')
  const [format, setFormat] = useState<BattleFormat>('1v1')
  const [crazyMode, setCrazyMode] = useState(false)
  const [speed, setSpeed] = useState<BattleSpeed>('normal')

  const [phase, setPhase] = useState<BattlePhase>('setup')
  const [currentSpin, setCurrentSpin] = useState(0)
  const [spinPulseKey, setSpinPulseKey] = useState(0)
  const [seats, setSeats] = useState<BattleSeat[]>(() => buildInitialSeats('1v1'))
  const [activeBuyIn, setActiveBuyIn] = useState<number>(100)
  const [statusBanner, setStatusBanner] = useState<string>(
    'Choose any of 21 GamPo slots, pick your arena format, and launch a 10-spin Bonus Battle!',
  )
  const [battleResultSummary, setBattleResultSummary] = useState<{
    playerWon: boolean
    isTie: boolean
    playerPayout: number
    combinedPot: number
    buyIn: number
    winnerHeadline: string
  } | null>(null)
  const [historyFeed, setHistoryFeed] = useState<BattleHistoryEntry[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const timerRef = useRef<number | null>(null)
  const runningRef = useRef(false)
  const mountedRef = useRef(true)
  const speedRef = useRef<BattleSpeed>(speed)
  const skipRequestedRef = useRef(false)

  useEffect(() => {
    speedRef.current = speed
  }, [speed])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      runningRef.current = false
    }
  }, [])

  const template = useMemo(() => getSlotTemplate(selectedSlotId), [selectedSlotId])
  const symbolLookup = useMemo(() => {
    const map = new Map<string, SlotSymbolDefinition>()
    for (const sym of template.symbols) map.set(sym.id, sym)
    return map
  }, [template])

  const tierSpec = useMemo(
    () => BUY_TIER_SPECS.find((t) => t.id === buyTier) ?? BUY_TIER_SPECS[0],
    [buyTier],
  )
  const formatSpec = useMemo(
    () => FORMAT_SPECS.find((f) => f.id === format) ?? FORMAT_SPECS[0],
    [format],
  )
  const effectiveSlotRtp = useMemo(
    () => oddsBoostedRtp(template.nominalRtpPct, oddsMode),
    [oddsMode, template.nominalRtpPct],
  )

  const buyInCost = useMemo(
    () => round2(Math.max(1, baseStake * tierSpec.costMult)),
    [baseStake, tierSpec.costMult],
  )
  const canAfford = balance >= buyInCost && buyInCost > 0
  const quickBaseStakes = useMemo(
    () => getQuickBaseStakes(balance, tierSpec.costMult),
    [balance, tierSpec.costMult],
  )

  const filteredSlots = useMemo(() => {
    const q = slotSearch.trim().toLowerCase()
    if (!q) return SLOT_TEMPLATE_LIST
    return SLOT_TEMPLATE_LIST.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.mechanicLabel.toLowerCase().includes(q) ||
        s.mechanicShortBadge.toLowerCase().includes(q),
    )
  }, [slotSearch])

  const combinedPot = useMemo(
    () => round2(seats.reduce((sum, seat) => sum + seat.totalPayout, 0)),
    [seats],
  )

  const leaderState = useMemo(
    () => determineLeaders(seats, format, crazyMode),
    [crazyMode, format, seats],
  )

  const handleSelectFormat = useCallback((nextFormat: BattleFormat) => {
    if (runningRef.current) return
    playSound('click')
    triggerHaptic('tap')
    setFormat(nextFormat)
    setSeats(buildInitialSeats(nextFormat))
    setBattleResultSummary(null)
    setCurrentSpin(0)
    setPhase('setup')
  }, [])

  const handleSelectSlot = useCallback(
    (nextSlotId: SlotTemplateId) => {
      if (runningRef.current) return
      playSound('click')
      triggerHaptic('tap')
      setSelectedSlotId(nextSlotId)
      setSlotPickerOpen(false)
      setSeats(buildInitialSeats(format))
      setBattleResultSummary(null)
      setCurrentSpin(0)
      setPhase('setup')
    },
    [format],
  )

  const handleRandomSlot = useCallback(() => {
    if (runningRef.current) return
    playSound('click')
    triggerHaptic('tap')
    const idx = nextInt('bonus-battles:random-slot', SLOT_TEMPLATE_LIST.length)
    const nextId = SLOT_TEMPLATE_LIST[idx].id
    setSelectedSlotId(nextId)
    setSeats(buildInitialSeats(format))
    setBattleResultSummary(null)
    setCurrentSpin(0)
    setPhase('setup')
  }, [format])

  const launchBattle = useCallback(() => {
    if (runningRef.current) return
    const currentBalance = walletStore.getState().balance
    const resolvedBuyIn = round2(Math.max(1, baseStake * tierSpec.costMult))
    if (resolvedBuyIn > currentBalance) {
      playSound('lose')
      setStatusBanner(`Need ${formatCredits(resolvedBuyIn)} to buy into this bonus battle.`)
      return
    }
    if (!walletStore.getState().placeStake(resolvedBuyIn, GAME_SLUG)) {
      playSound('lose')
      return
    }

    playSound('slotBonusIntro')
    triggerHaptic('spinKick')
    runningRef.current = true
    skipRequestedRef.current = false
    setSlotPickerOpen(false)
    setBigWin(null)
    setBattleResultSummary(null)
    setActiveBuyIn(resolvedBuyIn)
    setPhase('running')
    setCurrentSpin(0)
    setStatusBanner(
      `${crazyMode ? 'CRAZY MODE · ' : ''}${formatSpec.label} Bonus Battle live on ${template.title}!`,
    )

    const initialSeats = buildInitialSeats(format)
    setSeats(initialSeats)

    // Pre-initialize deterministic per-seat persistent bonus state across the 10 Free Spins
    const seatStates: SeatPersistentState[] = initialSeats.map((_, idx) => ({
      persistentMultiplier: tierSpec.startMult,
      multiplierSpots:
        template.signatureMechanic === 'multiplier-spots' && buyTier === 'super'
          ? { '2:2': 4, '3:2': 4 }
          : undefined,
      globalOrbMultiplier: template.signatureMechanic === 'orb-accumulator' ? tierSpec.startMult : undefined,
      trailStep: 0,
      roamingWilds: undefined,
      bookSpecialSymbolId:
        template.signatureMechanic === 'book-expand'
          ? chooseBookSpecialSymbol(template.id, `battle-book-seat-${idx}`)
          : undefined,
      stickyWildReels: [],
    }))

    // Pre-compute all 10 synchronized spins deterministically via real spinSlot engine
    // while stepping through visually spin-by-spin
    const battleReceipt = nextRoll(`bonus-battles:${template.id}:${format}`)
    const spinSnapshots: Array<{
      spinNum: number
      seatsSnapshot: BattleSeat[]
      bigHitThisSpin: boolean
    }> = []

    const workingSeats: BattleSeat[] = initialSeats.map((s) => ({
      ...s,
      spinRecords: [],
    }))

    for (let spinIdx = 1; spinIdx <= TOTAL_BONUS_SPINS; spinIdx += 1) {
      let bigHitThisSpin = false
      for (let sIdx = 0; sIdx < workingSeats.length; sIdx += 1) {
        const st = seatStates[sIdx]
        const evalRes: SlotEvaluation = spinSlot(template.id, baseStake, {
          freeSpin: true,
          featureTier: buyTier,
          persistentMultiplier: st.persistentMultiplier,
          previousSpots: st.multiplierSpots,
          previousGlobalOrbMult: st.globalOrbMultiplier,
          previousTrailStep: st.trailStep,
          previousRoamingWilds: st.roamingWilds,
          bookSpecialSymbolId: st.bookSpecialSymbolId,
          stickyWildReels: st.stickyWildReels,
          oddsMode,
        })

        // Advance per-seat bonus state cleanly from real engine output
        if (evalRes.multiplierSpots) st.multiplierSpots = evalRes.multiplierSpots
        if (evalRes.globalOrbMultiplier) st.globalOrbMultiplier = evalRes.globalOrbMultiplier
        if (evalRes.collectorTrail) st.trailStep = evalRes.collectorTrail.trailStep
        if (evalRes.roamingWilds) st.roamingWilds = evalRes.roamingWilds
        if (evalRes.expandedWildReels?.length) {
          const merged = new Set([...st.stickyWildReels, ...evalRes.expandedWildReels])
          st.stickyWildReels = Array.from(merged).slice(0, 3)
        }
        if (evalRes.cascadeMultiplier > st.persistentMultiplier && template.mechanicFamily === 'tumble') {
          st.persistentMultiplier = Math.min(25, Math.max(st.persistentMultiplier, evalRes.cascadeMultiplier))
        }

        const spinPayout = round2(Math.max(0, evalRes.totalPayout))
        const spinMult = baseStake > 0 ? round2(spinPayout / baseStake) : 0
        if (spinMult >= 25) bigHitThisSpin = true

        const activeMultBadge = round2(
          Math.max(
            1,
            st.globalOrbMultiplier ?? 1,
            evalRes.collectorTrail?.stageMultiplier ?? 1,
            st.persistentMultiplier,
          ),
        )

        const seat = workingSeats[sIdx]
        seat.totalPayout = round2(seat.totalPayout + spinPayout)
        seat.lastSpinPayout = spinPayout
        seat.lastSpinMultiplier = spinMult
        seat.lastGrid = evalRes.grid
        seat.lastWinningCells = evalRes.winningCells
        seat.lastEventHeadline = evalRes.uniqueEvent?.headline ?? null
        seat.activeMultBadge = activeMultBadge
        seat.spinRecords = [
          ...seat.spinRecords,
          {
            spinNumber: spinIdx,
            payout: spinPayout,
            multiplier: spinMult,
            headline: evalRes.uniqueEvent?.headline ?? null,
          },
        ]
      }

      spinSnapshots.push({
        spinNum: spinIdx,
        seatsSnapshot: workingSeats.map((s) => ({
          ...s,
          spinRecords: [...s.spinRecords],
          lastWinningCells: [...s.lastWinningCells],
        })),
        bigHitThisSpin,
      })
    }

    const finalizeBattle = (finalSeatsRaw: BattleSeat[]) => {
      if (!mountedRef.current) return
      const pot = round2(finalSeatsRaw.reduce((sum, s) => sum + s.totalPayout, 0))
      const finalLeaders = determineLeaders(finalSeatsRaw, format, crazyMode)

      let playerPayout = 0
      let playerWon = false
      let isTie = false
      let winnerHeadline = ''

      if (format === '2v2') {
        if (finalLeaders.winningTeam === 'tie') {
          isTie = true
          playerWon = true
          playerPayout = round2(pot * 0.25)
          winnerHeadline = `TEAM TIE! Split 25% share (${formatCredits(playerPayout)})`
        } else if (finalLeaders.winningTeam === 'alpha') {
          playerWon = true
          playerPayout = round2(pot * 0.5)
          winnerHeadline = crazyMode
            ? `CRAZY 2v2 VICTORY! Team Alpha splits ${formatCredits(pot)} (Your 50%: ${formatCredits(playerPayout)})`
            : `2v2 TEAM VICTORY! Team Alpha sweeps ${formatCredits(pot)} (Your 50%: ${formatCredits(playerPayout)})`
        } else {
          playerWon = false
          playerPayout = 0
          winnerHeadline = crazyMode
            ? `Team Bravo posted the lower total and claimed ${formatCredits(pot)}`
            : `Team Bravo swept the ${formatCredits(pot)} battle pot`
        }
      } else {
        const leaderIds = finalLeaders.leaderSeatIds
        const playerInLead = leaderIds.has('player')
        if (leaderIds.size > 1 && playerInLead) {
          isTie = true
          playerWon = true
          playerPayout = round2(pot / leaderIds.size)
          winnerHeadline = `DEAD-HEAT SPLIT! You claim ${formatCredits(playerPayout)}`
        } else if (playerInLead) {
          playerWon = true
          playerPayout = pot
          winnerHeadline = crazyMode
            ? `CRAZY MODE SWEEP! Lowest bonus wins entire ${formatCredits(pot)} pot!`
            : `BATTLE CHAMPION! You sweep the entire ${formatCredits(pot)} pot!`
        } else {
          playerWon = false
          playerPayout = 0
          const winnerNames = finalSeatsRaw
            .filter((s) => leaderIds.has(s.id))
            .map((s) => s.name)
            .join(' & ')
          winnerHeadline = `${winnerNames} swept the ${formatCredits(pot)} pot`
        }
      }

      const settledSeats: BattleSeat[] = finalSeatsRaw.map((seat) => ({
        ...seat,
        isWinner: finalLeaders.leaderSeatIds.has(seat.id),
        isTied: isTie && finalLeaders.leaderSeatIds.has(seat.id),
      }))

      const multOnBuyIn = resolvedBuyIn > 0 ? round2(playerPayout / resolvedBuyIn) : 0
      const net = round2(playerPayout - resolvedBuyIn)

      walletStore.getState().creditReturn(playerPayout, GAME_SLUG, {
        slotId: template.id,
        format,
        crazyMode,
        buyTier,
        combinedPot: pot,
        playerWon,
        multiplier: multOnBuyIn,
        nonce: battleReceipt.nonce,
      })

      if (playerWon && playerPayout > 0) {
        if (multOnBuyIn >= 5 || format === '2v2') {
          setCutIn({
            id: `bb-win-${Date.now()}-${battleReceipt.nonce}`,
            badge: format === '2v2' ? '4-WAY BATTLE VICTORY' : 'BATTLE VICTORY',
            title: `${multOnBuyIn.toFixed(1)}× SWEEP!`,
            subtitle: `${template.title} · +${compactGc(playerPayout)}`,
            mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
            accentHex: '#facc15',
            secondaryHex: '#10b981',
          })
        }
        if (multOnBuyIn >= 3) {
          playSound('bigwin')
          triggerHaptic('bigWin')
          setBigWin({ amount: playerPayout, multiplier: multOnBuyIn })
        } else {
          playSound('win')
          triggerHaptic('win')
        }
        confetti({
          particleCount: multOnBuyIn >= 3 ? 120 : 75,
          spread: 76,
          origin: { y: 0.56 },
        })
      } else {
        playSound('lose')
      }

      const betResult: BetResult = {
        id: `bb-${Date.now().toString(36)}-${battleReceipt.nonce}`,
        game: GAME_SLUG,
        stake: resolvedBuyIn,
        payout: playerPayout,
        net,
        multiplier: multOnBuyIn,
        won: playerWon && playerPayout >= resolvedBuyIn,
        nonce: battleReceipt.nonce,
        roll: battleReceipt.roll,
        fairness: battleReceipt,
        createdAt: Date.now(),
        meta: {
          slot: template.title,
          format,
          crazyMode,
          combinedPot: pot,
        },
      }

      const winnerLabel =
        format === '2v2'
          ? finalLeaders.winningTeam === 'alpha'
            ? 'Team Alpha'
            : finalLeaders.winningTeam === 'bravo'
              ? 'Team Bravo'
              : 'Tie Split'
          : settledSeats
              .filter((s) => s.isWinner)
              .map((s) => s.name)
              .join(' & ')

      setSeats(settledSeats)
      setCurrentSpin(TOTAL_BONUS_SPINS)
      setPhase('settled')
      setStatusBanner(winnerHeadline)
      setBattleResultSummary({
        playerWon,
        isTie,
        playerPayout,
        combinedPot: pot,
        buyIn: resolvedBuyIn,
        winnerHeadline,
      })
      setResults((prev) => [betResult, ...prev].slice(0, 14))
      setHistoryFeed((prev) =>
        [
          {
            id: betResult.id,
            slotId: template.id,
            slotTitle: template.title,
            format,
            crazyMode,
            buyIn: resolvedBuyIn,
            combinedPot: pot,
            playerPayout,
            playerWon,
            isTie,
            winnerLabel,
            createdAt: Date.now(),
          },
          ...prev,
        ].slice(0, 10),
      )
      runningRef.current = false
    }

    let stepIndex = 0
    const playStep = () => {
      if (!mountedRef.current) return
      if (skipRequestedRef.current || speedRef.current === 'instant') {
        const lastSnap = spinSnapshots[spinSnapshots.length - 1]
        setSpinPulseKey((k) => k + 1)
        finalizeBattle(lastSnap.seatsSnapshot)
        return
      }

      const snap = spinSnapshots[stepIndex]
      setSeats(snap.seatsSnapshot)
      setCurrentSpin(snap.spinNum)
      setSpinPulseKey((k) => k + 1)

      if (snap.bigHitThisSpin) {
        playSound('slotCoinShower')
        triggerHaptic('teasePulse')
      } else {
        playSound('slotStop')
      }

      stepIndex += 1
      if (stepIndex >= spinSnapshots.length) {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null
          finalizeBattle(snap.seatsSnapshot)
        }, speedRef.current === 'turbo' ? 220 : 480)
        return
      }

      const delay =
        SPEED_SPECS.find((sp) => sp.id === speedRef.current)?.delayMs ?? 680
      timerRef.current = window.setTimeout(playStep, delay)
    }

    timerRef.current = window.setTimeout(
      playStep,
      speedRef.current === 'instant' ? 30 : 180,
    )
  }, [baseStake, buyTier, crazyMode, format, formatSpec.label, oddsMode, template, tierSpec])

  const handleSkipBattle = useCallback(() => {
    if (!runningRef.current) return
    playSound('click')
    skipRequestedRef.current = true
  }, [])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (phase === 'running') {
      handleSkipBattle()
      return
    }
    if (canAfford) {
      launchBattle()
    }
  }, Boolean(bigWin) || phase === 'running' || canAfford)

  const seatGridColsClass =
    format === '1v1'
      ? 'grid-cols-1 sm:grid-cols-2'
      : format === '1v1v1'
        ? 'grid-cols-1 md:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={phase === 'running'}
      results={results}
    >
      <div className="mx-auto flex w-full min-w-0 max-w-[1360px] flex-col gap-2.5 overflow-x-clip md:gap-3.5">
        {/* Top Showdown Header & Live Pot HUD */}
        <div
          className="relative overflow-hidden rounded-2xl border p-2.5 sm:p-4"
          style={{
            borderColor: crazyMode ? 'rgba(192,132,252,0.55)' : `${template.atmosphere.accentHex}44`,
            background: crazyMode
              ? 'radial-gradient(circle at 18% 0%, rgba(168,85,247,0.22), transparent 55%), linear-gradient(180deg, #161126 0%, #0b0e18 100%)'
              : `radial-gradient(circle at 18% 0%, ${template.atmosphere.accentHex}22, transparent 55%), linear-gradient(180deg, #132130 0%, #0b131d 100%)`,
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Title + Active Slot Identity */}
            <div className="flex min-w-0 items-center gap-3">
              <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-slate-950 shadow-lg sm:h-14 sm:w-14">
                <img
                  src={template.cover}
                  alt={template.title}
                  className="h-full w-full object-cover"
                />
                <span
                  className="absolute inset-x-0 bottom-0 bg-black/75 py-0.5 text-center text-[8px] font-black uppercase tracking-wider"
                  style={{ color: template.atmosphere.accentHex }}
                >
                  {template.reels}×{template.rows}
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                    <Swords className="h-3 w-3" />
                    Bonus Battles
                  </span>
                  {crazyMode && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-400/60 bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-fuchsia-200">
                      <Skull className="h-3 w-3" />
                      Crazy · Lowest Wins
                    </span>
                  )}
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums"
                    style={{
                      borderColor: `${oddsCfg.accentHex}50`,
                      backgroundColor: `${oddsCfg.accentHex}16`,
                      color: oddsCfg.accentHex,
                    }}
                  >
                    {effectiveSlotRtp.toFixed(1)}% RTP · {oddsCfg.shortLabel}
                  </span>
                </div>
                <h2 className="mt-1 truncate text-base font-black tracking-tight text-white sm:text-lg">
                  {template.title}{' '}
                  <span className="text-xs font-bold text-slate-400">
                    · {template.mechanicShortBadge}
                  </span>
                </h2>
              </div>
            </div>

            {/* Live Combined Multi-Seat Bonus Pot + Spin Progress */}
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <div className="rounded-xl border border-amber-400/35 bg-slate-950/75 px-3 py-2 text-right shadow-inner">
                <span className="block text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-amber-300/85">
                  {phase === 'setup' ? 'Projected Pot' : 'Live Bonus Pot'}
                </span>
                <strong className="block text-base font-black text-amber-300 tabular-nums sm:text-lg">
                  {phase === 'setup'
                    ? compactGc(buyInCost * formatSpec.seats)
                    : compactGc(combinedPot)}
                </strong>
              </div>

              <div className="rounded-xl border border-slate-500/30 bg-slate-950/75 px-3 py-2 text-center">
                <span className="block text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-slate-400">
                  Bonus Spins
                </span>
                <strong className="block text-base font-black text-white tabular-nums sm:text-lg">
                  {currentSpin}
                  <span className="text-xs font-bold text-slate-400">/{TOTAL_BONUS_SPINS}</span>
                </strong>
              </div>
            </div>
          </div>

          {/* 2v2 Live Team Score Tug-of-War Ribbon */}
          {format === '2v2' && (
            <div className="mt-3 rounded-xl border border-white/10 bg-slate-950/70 p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-black">
                <span className="inline-flex items-center gap-1.5 text-emerald-300 tabular-nums">
                  <Shield className="h-3.5 w-3.5" />
                  TEAM ALPHA (You + Ally): {formatCredits(leaderState.alphaTotal)}
                  {leaderState.winningTeam === 'alpha' && (
                    <Crown className="h-3.5 w-3.5 text-amber-300" />
                  )}
                </span>
                <span className="inline-flex items-center gap-1.5 text-rose-300 tabular-nums">
                  {leaderState.winningTeam === 'bravo' && (
                    <Crown className="h-3.5 w-3.5 text-amber-300" />
                  )}
                  TEAM BRAVO: {formatCredits(leaderState.bravoTotal)}
                </span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
                {(() => {
                  const sum = leaderState.alphaTotal + leaderState.bravoTotal
                  const alphaPct = sum > 0 ? Math.max(8, Math.min(92, (leaderState.alphaTotal / sum) * 100)) : 50
                  return (
                    <>
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-emerald-300 transition-all duration-300"
                        style={{ width: `${alphaPct}%` }}
                      />
                      <div
                        className="h-full bg-gradient-to-r from-rose-400 to-rose-600 transition-all duration-300"
                        style={{ width: `${100 - alphaPct}%` }}
                      />
                    </>
                  )
                })()}
              </div>
            </div>
          )}

          {/* Status Ticker */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-300">{statusBanner}</span>
            {phase === 'running' && (
              <button
                type="button"
                onClick={handleSkipBattle}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-black text-amber-200 transition hover:bg-amber-500/25"
              >
                <Zap className="h-3 w-3" />
                Skip to Result
              </button>
            )}
          </div>
        </div>

        {/* Battle Configuration Deck */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 shadow-lg">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Slot Picker Trigger + Randomizer (4 cols) */}
            <div className="flex flex-col gap-2 lg:col-span-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  1. Slot Cabinet ({SLOT_TEMPLATE_LIST.length} Titles)
                </span>
                <button
                  type="button"
                  disabled={phase === 'running'}
                  onClick={handleRandomSlot}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-2 py-0.5 text-[10px] font-bold text-slate-300 transition hover:border-amber-400/50 hover:text-amber-300 disabled:opacity-40"
                >
                  <Shuffle className="h-3 w-3" />
                  Random
                </button>
              </div>
              <button
                type="button"
                disabled={phase === 'running'}
                onClick={() => {
                  playSound('click')
                  setSlotPickerOpen((open) => !open)
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-2 text-left transition hover:border-[var(--accent-primary)]/60 disabled:opacity-50"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <img
                    src={template.cover}
                    alt={template.title}
                    className="h-9 w-9 shrink-0 rounded-lg border border-white/15 object-cover"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-black text-white">{template.title}</div>
                    <div className="truncate text-[10px] font-semibold text-slate-400">
                      {template.volatility} · Max {template.maxWin}
                    </div>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-800/90 px-2 py-1 text-[10px] font-bold text-slate-200">
                  Browse
                  {slotPickerOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </span>
              </button>
            </div>

            {/* Format + Crazy Mode + Speed (4 cols) */}
            <div className="flex flex-col gap-2 lg:col-span-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  2. Format &amp; Rules
                </span>
                <button
                  type="button"
                  disabled={phase === 'running'}
                  onClick={() => {
                    playSound('click')
                    setCrazyMode((prev) => !prev)
                  }}
                  aria-pressed={crazyMode}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black transition disabled:opacity-40 ${
                    crazyMode
                      ? 'border-fuchsia-400 bg-fuchsia-500/25 text-fuchsia-200 shadow-[0_0_12px_rgba(217,70,239,0.35)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-400 hover:text-white'
                  }`}
                >
                  <Skull className="h-3 w-3" />
                  Crazy Mode {crazyMode ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {FORMAT_SPECS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={phase === 'running'}
                    onClick={() => handleSelectFormat(item.id)}
                    className={`rounded-xl border px-2 py-2 text-center text-xs font-black transition disabled:opacity-40 ${
                      format === item.id
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                        : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-300 hover:text-white'
                    }`}
                  >
                    <span className="block leading-none">{item.label}</span>
                    <span className="mt-0.5 block text-[9px] font-semibold opacity-75">
                      {item.seats} Seats
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400">
                  <Gauge className="h-3 w-3" />
                  Speed
                </span>
                <div className="grid flex-1 grid-cols-3 gap-1">
                  {SPEED_SPECS.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setSpeed(sp.id)
                      }}
                      className={`rounded-lg border px-1.5 py-1 text-[10px] font-extrabold transition ${
                        speed === sp.id
                          ? 'border-amber-400/70 bg-amber-400/15 text-amber-300'
                          : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-400 hover:text-white'
                      }`}
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Stake + Buy Tier + Launch CTA (4 cols) */}
            <div className="flex flex-col gap-2 lg:col-span-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  3. Stake &amp; Feature Buy
                </span>
                <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                  Bal: {compactGc(balance)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {BUY_TIER_SPECS.map((tier) => (
                  <button
                    key={tier.id}
                    type="button"
                    disabled={phase === 'running'}
                    onClick={() => {
                      playSound('click')
                      setBuyTier(tier.id)
                    }}
                    className={`rounded-lg border px-2 py-1.5 text-left transition disabled:opacity-40 ${
                      buyTier === tier.id
                        ? 'border-amber-400 bg-amber-400/15 text-amber-200'
                        : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-400 hover:text-white'
                    }`}
                  >
                    <span className="block text-[10px] font-black leading-tight">{tier.shortLabel}</span>
                    <span className="block text-[9px] opacity-75">
                      {tier.id === 'standard' ? '10 Free Spins' : '2× Start Boost'}
                    </span>
                  </button>
                ))}
              </div>

              {/* Base Spin Stake Input + Quick Pills */}
              <div className="flex items-center gap-1.5">
                <label className="sr-only" htmlFor="bonus-battle-base-stake">
                  Base Spin Stake in GC
                </label>
                <div className="relative flex-1">
                  <input
                    id="bonus-battle-base-stake"
                    type="number"
                    min={0.1}
                    step={0.1}
                    disabled={phase === 'running'}
                    value={baseStake}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      if (Number.isFinite(val) && val >= 0) setBaseStake(round2(Math.max(0.1, val)))
                    }}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 pr-12 text-xs font-black text-white tabular-nums focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-50"
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">
                    GC/spin
                  </span>
                </div>
                <button
                  type="button"
                  disabled={phase === 'running'}
                  onClick={() => {
                    playSound('click')
                    setBaseStake((s) => round2(Math.max(0.1, s / 2)))
                  }}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1.5 text-[10px] font-black text-slate-300 hover:text-white disabled:opacity-40"
                >
                  ½×
                </button>
                <button
                  type="button"
                  disabled={phase === 'running'}
                  onClick={() => {
                    playSound('click')
                    setBaseStake((s) => round2(Math.min(Math.max(0.1, balance / tierSpec.costMult), s * 2)))
                  }}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1.5 text-[10px] font-black text-slate-300 hover:text-white disabled:opacity-40"
                >
                  2×
                </button>
              </div>

              <div className="flex flex-wrap gap-1">
                {quickBaseStakes.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={phase === 'running'}
                    onClick={() => {
                      playSound('chip')
                      triggerHaptic('tap')
                      setBaseStake(chip)
                    }}
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold tabular-nums transition disabled:opacity-40 ${
                      Math.abs(baseStake - chip) < 0.001
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300 hover:text-white'
                    }`}
                  >
                    {chip} GC
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Expandable All-21 Slots Selector Grid */}
          <AnimatePresence>
            {slotPickerOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="mt-3 border-t border-[var(--border)] pt-3">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-black text-white">
                      Select Any of GamPo&apos;s {SLOT_TEMPLATE_LIST.length} Slots
                    </span>
                    <div className="relative w-full sm:w-64">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={slotSearch}
                        onChange={(e) => setSlotSearch(e.target.value)}
                        placeholder="Filter by title or mechanic..."
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-[var(--accent-primary)] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid max-h-[260px] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {filteredSlots.map((slot) => {
                      const active = slot.id === selectedSlotId
                      return (
                        <button
                          key={slot.id}
                          type="button"
                          onClick={() => handleSelectSlot(slot.id)}
                          className={`flex items-center gap-2 rounded-xl border p-2 text-left transition ${
                            active
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15'
                              : 'border-[var(--border)] bg-[var(--bg-canvas)]/80 hover:border-slate-500'
                          }`}
                        >
                          <img
                            src={slot.cover}
                            alt={slot.title}
                            className="h-10 w-10 shrink-0 rounded-lg border border-white/10 object-cover"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[11px] font-black text-white">
                              {slot.title}
                            </div>
                            <div className="truncate text-[9.5px] font-semibold text-slate-400">
                              {slot.mechanicShortBadge}
                            </div>
                            <div className="text-[9px] font-bold text-amber-300 tabular-nums">
                              Max {slot.maxWin}
                            </div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Primary Launch / Rematch Bar */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border)] pt-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 font-bold text-slate-300 tabular-nums">
                Your Buy-In:{' '}
                <strong className="text-white">{formatCredits(buyInCost)}</strong>
              </span>
              <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 font-bold text-slate-300 tabular-nums">
                Seats: <strong className="text-white">{formatSpec.seats}</strong>
              </span>
              <span className="hidden rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 font-bold text-slate-400 sm:inline">
                Virtual Practice Credits (GC) Only
              </span>
            </div>

            <button
              type="button"
              disabled={phase === 'running' || !canAfford}
              onClick={launchBattle}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#00b84c] px-5 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(0,231,1,0.35)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
            >
              {phase === 'settled' ? (
                <>
                  <RotateCcw className="h-4 w-4" />
                  Rematch ({formatCredits(buyInCost)})
                </>
              ) : phase === 'running' ? (
                <>
                  <Flame className="h-4 w-4 animate-pulse" />
                  Spinning {currentSpin}/{TOTAL_BONUS_SPINS}...
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  Launch Bonus Battle ({formatCredits(buyInCost)})
                </>
              )}
            </button>
          </div>
        </div>

        {/* Arena Status & Settled Winner Banner (permanently reserved slot so battle settle causes 0px shift) */}
        <div
          className={`flex min-h-[68px] flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 shadow-xl transition-colors ${
            phase === 'settled' && battleResultSummary
              ? battleResultSummary.playerWon
                ? 'border-emerald-400/60 bg-gradient-to-r from-emerald-950/90 via-emerald-900/55 to-slate-950/90'
                : 'border-rose-500/45 bg-gradient-to-r from-rose-950/85 via-slate-900/80 to-slate-950/90'
              : 'border-[var(--border)] bg-[var(--bg-panel)]/75'
          }`}
        >
          {phase === 'settled' && battleResultSummary ? (
            <>
              <div className="flex items-center gap-3">
                <div
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border ${
                    battleResultSummary.playerWon
                      ? 'border-amber-300/60 bg-amber-400/20 text-amber-300'
                      : 'border-rose-400/50 bg-rose-500/20 text-rose-300'
                  }`}
                >
                  {battleResultSummary.playerWon ? (
                    <Trophy className="h-5 w-5" />
                  ) : (
                    <Swords className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-300">
                    {battleResultSummary.playerWon
                      ? battleResultSummary.isTie
                        ? 'Split Pot Settled'
                        : 'Bonus Battle Swept'
                      : 'Battle Settled'}
                  </p>
                  <p className="text-sm font-black text-white sm:text-base">
                    {battleResultSummary.winnerHeadline}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="rounded-xl border border-white/10 bg-black/35 px-3 py-1.5 text-right">
                  <span className="block text-[9.5px] font-bold uppercase text-slate-400">
                    Your Return
                  </span>
                  <strong
                    className={`text-sm font-black tabular-nums ${
                      battleResultSummary.playerPayout > 0 ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    {formatCredits(battleResultSummary.playerPayout)}
                  </strong>
                </div>
                <button
                  type="button"
                  disabled={!canAfford}
                  onClick={launchBattle}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-black text-slate-950 transition hover:bg-amber-300 disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Rematch
                </button>
              </div>
            </>
          ) : (
            <div className="flex w-full items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/10 bg-black/35 text-amber-300">
                  <Swords className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
                    {phase === 'running' ? 'Battle In Progress' : 'Arena Standby'}
                  </p>
                  <p className="text-sm font-bold text-slate-200">
                    {phase === 'running'
                      ? 'Synchronized bonus cabinets spinning…'
                      : 'Select slot & launch Bonus Battle to compete for the combined pot'}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Multi-Cabinet Synchronized Arena Grid */}
        <div className={`grid gap-3 ${seatGridColsClass}`}>
          {seats.map((seat) => {
            const isLeading = leaderState.leaderSeatIds.has(seat.id)
            const winningSet = new Set(seat.lastWinningCells.map(([c, r]) => `${c}:${r}`))
            const cols = seat.lastGrid?.length ?? Math.min(template.reels, 5)
            const rows = seat.lastGrid?.[0]?.length ?? Math.min(template.rows, 4)
            const totalMultOfBase = baseStake > 0 ? round2(seat.totalPayout / baseStake) : 0
            const pctOfBuyIn =
              activeBuyIn > 0 ? Math.round((seat.totalPayout / activeBuyIn) * 100) : 0

            return (
              <div
                key={seat.id}
                className={`relative flex flex-col overflow-hidden rounded-2xl border bg-[#0c1623] p-3 transition-all duration-200 ${
                  seat.isWinner
                    ? 'border-amber-300 ring-2 ring-amber-300/60 shadow-[0_0_28px_rgba(251,191,36,0.28)]'
                    : isLeading
                      ? crazyMode
                        ? 'border-fuchsia-400/80 shadow-[0_0_22px_rgba(217,70,239,0.22)]'
                        : 'border-amber-400/70 shadow-[0_0_22px_rgba(251,191,36,0.18)]'
                      : 'border-[var(--border)]'
                }`}
              >
                {/* Seat Top Bar + Dynamic Crown Leader Badge */}
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border"
                      style={{
                        borderColor: `${seat.accent}70`,
                        backgroundColor: `${seat.accent}1f`,
                        color: seat.accent,
                      }}
                    >
                      {seat.role === 'you' ? (
                        <User className="h-4 w-4" />
                      ) : seat.role === 'ally' ? (
                        <Users className="h-4 w-4" />
                      ) : (
                        <Bot className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-black text-white">{seat.name}</span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[8.5px] font-black uppercase tracking-wider"
                          style={{
                            backgroundColor: `${seat.accent}24`,
                            color: seat.accent,
                          }}
                        >
                          {seat.tag}
                        </span>
                      </div>
                      {format === '2v2' && (
                        <span
                          className={`text-[9.5px] font-extrabold uppercase tracking-wider ${
                            seat.team === 'alpha' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {seat.team === 'alpha' ? 'Team Alpha' : 'Team Bravo'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Dynamic Real-Time Crown Leader Badge */}
                  <AnimatePresence mode="wait">
                    {(isLeading || seat.isWinner) && (
                      <motion.span
                        key={`${seat.id}-${seat.isWinner ? 'win' : 'lead'}`}
                        initial={{ scale: 0.72, opacity: 0, rotate: -10 }}
                        animate={{ scale: 1, opacity: 1, rotate: 0 }}
                        exit={{ scale: 0.75, opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 420, damping: 20 }}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider ${
                          seat.isWinner
                            ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.7)]'
                            : crazyMode
                              ? 'border-fuchsia-300/70 bg-fuchsia-500/25 text-fuchsia-200'
                              : 'border-amber-300/70 bg-amber-400/20 text-amber-200'
                        }`}
                      >
                        <Crown className="h-3 w-3" />
                        {seat.isWinner
                          ? seat.isTied
                            ? 'Split'
                            : 'Winner'
                          : crazyMode
                            ? 'Lowest'
                            : 'Leader'}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </div>

                {/* Mini Cabinet Reel Showcase */}
                <div
                  className="relative overflow-hidden rounded-xl border p-2"
                  style={{
                    borderColor: `${template.atmosphere.accentHex}38`,
                    background: `radial-gradient(circle at 50% 0%, ${template.atmosphere.accentHex}1c, transparent 70%), #070d16`,
                  }}
                >
                  {/* Cabinet Mini Header Strip */}
                  <div className="mb-1.5 flex items-center justify-between gap-1 text-[9.5px] font-bold text-slate-400">
                    <span className="truncate">{template.title}</span>
                    <div className="flex items-center gap-1">
                      {seat.activeMultBadge > 1 && (
                        <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-black text-amber-300 tabular-nums">
                          {seat.activeMultBadge}×
                        </span>
                      )}
                      <span className="tabular-nums">
                        {seat.spinRecords.length}/{TOTAL_BONUS_SPINS}
                      </span>
                    </div>
                  </div>

                  {/* Mini Slot Grid */}
                  {seat.lastGrid ? (
                    <motion.div
                      key={`${seat.id}-grid-${spinPulseKey}`}
                      initial={{ opacity: 0.72, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16 }}
                      className="grid gap-1"
                      style={{
                        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                      }}
                    >
                      {Array.from({ length: rows }).map((_, rowIdx) =>
                        Array.from({ length: cols }).map((__, colIdx) => {
                          const symId = seat.lastGrid?.[colIdx]?.[rowIdx] ?? ''
                          const sym = symbolLookup.get(symId)
                          const isWinning = winningSet.has(`${colIdx}:${rowIdx}`)
                          return (
                            <MiniReelCell
                              key={`${colIdx}-${rowIdx}`}
                              symbol={sym}
                              isWinning={isWinning}
                              accentHex={template.atmosphere.accentHex}
                            />
                          )
                        }),
                      )}
                    </motion.div>
                  ) : (
                    <div className="relative flex aspect-[5/3] items-center justify-center overflow-hidden rounded-lg border border-white/10">
                      <img
                        src={template.cover}
                        alt={template.title}
                        className="h-full w-full object-cover opacity-55"
                      />
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/55 px-2 text-center">
                        <Sparkles
                          className="mb-1 h-4 w-4"
                          style={{ color: template.atmosphere.accentHex }}
                        />
                        <span className="text-[10px] font-black uppercase tracking-wider text-white">
                          Ready for Bonus
                        </span>
                        <span className="text-[9px] font-semibold text-slate-300">
                          {TOTAL_BONUS_SPINS} Free Spins
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Live Spin-by-Spin Floating Hit Popup */}
                  <AnimatePresence mode="wait">
                    {seat.spinRecords.length > 0 && (
                      <motion.div
                        key={`${seat.id}-pop-${seat.spinRecords.length}`}
                        initial={{ opacity: 0, y: 8, scale: 0.85 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2 }}
                        className="mt-1.5 flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/85 px-2 py-1 text-[10px]"
                      >
                        <span className="truncate font-bold text-slate-400">
                          {seat.lastEventHeadline
                            ? seat.lastEventHeadline
                            : `Spin ${seat.spinRecords.length}`}
                        </span>
                        <span
                          className={`shrink-0 font-black tabular-nums ${
                            seat.lastSpinPayout >= baseStake * 15
                              ? 'text-amber-300'
                              : seat.lastSpinPayout > 0
                                ? 'text-emerald-300'
                                : 'text-slate-500'
                          }`}
                        >
                          {seat.lastSpinPayout > 0
                            ? `+${formatCredits(seat.lastSpinPayout)} (${seat.lastSpinMultiplier.toFixed(1)}×)`
                            : '0.00 GC'}
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* 10-Spin Pip Sparkline */}
                <div className="mt-2 grid grid-cols-10 gap-1" aria-label={`${seat.name} spin progress`}>
                  {Array.from({ length: TOTAL_BONUS_SPINS }).map((_, idx) => {
                    const rec = seat.spinRecords[idx]
                    const toneClass = !rec
                      ? 'bg-slate-800'
                      : rec.multiplier >= 15
                        ? 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]'
                        : rec.payout > 0
                          ? 'bg-emerald-400'
                          : 'bg-slate-600'
                    return (
                      <span
                        key={idx}
                        title={
                          rec
                            ? `Spin ${rec.spinNumber}: ${formatCredits(rec.payout)} (${rec.multiplier}×)`
                            : `Spin ${idx + 1}: Pending`
                        }
                        className={`h-1.5 rounded-full transition-colors ${toneClass}`}
                      />
                    )
                  })}
                </div>

                {/* Escalating Total GC & Multiplier Footer */}
                <div className="mt-2.5 flex items-end justify-between border-t border-white/10 pt-2">
                  <div>
                    <span className="block text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                      Bonus Total
                    </span>
                    <strong className="text-base font-black text-white tabular-nums">
                      {formatCredits(seat.totalPayout)}
                    </strong>
                  </div>
                  <div className="text-right">
                    <span className="block text-[10px] font-black text-amber-300 tabular-nums">
                      {totalMultOfBase.toFixed(1)}× bet
                    </span>
                    <span className="block text-[9.5px] font-semibold text-slate-400 tabular-nums">
                      {pctOfBuyIn}% of buy
                    </span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Recent Battles Feed */}
        {historyFeed.length > 0 && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                Recent Bonus Battles
              </span>
              <span className="text-[10px] font-semibold text-slate-400">
                Deterministic Slot Engine · Practice GC
              </span>
            </div>
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5">
              {historyFeed.map((item) => (
                <div
                  key={item.id}
                  className={`shrink-0 rounded-xl border px-3 py-2 text-xs ${
                    item.playerWon
                      ? 'border-emerald-400/40 bg-emerald-500/10'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/75'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-black text-white">
                    <span>{item.slotTitle}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-300">
                      {item.format}
                    </span>
                    {item.crazyMode && (
                      <span className="rounded bg-fuchsia-500/25 px-1.5 py-0.5 text-[9px] text-fuchsia-200">
                        CRAZY
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-3 text-[10.5px] tabular-nums">
                    <span className="text-slate-400">Pot {compactGc(item.combinedPot)}</span>
                    <strong className={item.playerWon ? 'text-emerald-300' : 'text-rose-300'}>
                      {item.playerWon ? `+${compactGc(item.playerPayout)}` : item.winnerLabel}
                    </strong>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Sticky Mobile Thumb-First Dock (< md) */}
        <div
          data-mobile-show-dock="true"
          className="sticky bottom-0 z-30 mt-auto w-full rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.48)] backdrop-blur-md md:hidden"
        >
          <div className="mb-2 flex items-center justify-between gap-1.5">
            <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {quickBaseStakes.map((chip) => {
                const active = Math.abs(baseStake - chip) < 0.001
                return (
                  <button
                    key={`mob-bb-${chip}`}
                    type="button"
                    disabled={phase === 'running'}
                    onClick={() => {
                      playSound('chip')
                      triggerHaptic('tap')
                      setBaseStake(chip)
                    }}
                    className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-40 ${
                      active
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                    }`}
                  >
                    {chip}
                  </button>
                )
              })}
              <span className="shrink-0 rounded-lg border border-white/15 bg-slate-900/80 px-2 py-1 text-[10px] font-black text-slate-300">
                {formatSpec.label}
              </span>
            </div>
            <span className="shrink-0 rounded-lg border border-amber-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-amber-300 tabular-nums">
              {compactGc(buyInCost)}
            </span>
          </div>

          {phase === 'running' ? (
            <button
              type="button"
              onClick={handleSkipBattle}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400/60 bg-amber-500/25 px-4 py-2.5 text-sm font-black text-amber-200 active:scale-[0.98]"
            >
              <Zap className="h-4 w-4" />
              <span>Skip to Result ({currentSpin}/{TOTAL_BONUS_SPINS})</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canAfford}
              onClick={launchBattle}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#00b84c] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_22px_rgba(0,231,1,0.35)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {phase === 'settled' ? (
                <>
                  <RotateCcw className="h-4 w-4" />
                  <span>Start Battle · Rematch ({compactGc(buyInCost)})</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  <span>Start Battle ({compactGc(buyInCost)})</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <AnimeCutInOverlay
        payload={cutIn}
        onComplete={() => setCutIn(null)}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="bonus-battles"
        gameTitle={`Bonus Battles · ${template.title}`}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default BonusBattlesGame
