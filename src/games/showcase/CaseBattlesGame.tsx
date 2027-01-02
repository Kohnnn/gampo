import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  Crown,
  Flame,
  Package,
  Play,
  Plus,
  RotateCcw,
  Search,
  Shield,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../../core/audio'
import {
  computeCaseEv,
  loadAllContainers,
  loadCsPricesIndex,
  rollCaseDrop,
  rolledDropToCaseDrop,
  type AllContainersBundle,
  type CsCaseDef,
  type CsPricesIndex,
  type RolledSkinDrop,
} from '../../core/csEconomy'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import type { BetResult, CaseDrop, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { PixiCaseReel, resolveCaseImageUrl, type CaseReelItem } from '../../engines/showcase/PixiCaseReel'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'

// ---------------------------------------------------------------------------
// Constants & Types
// ---------------------------------------------------------------------------

const GAME_SLUG = 'case-battles' as GameSlug
const BASE_ARENA_RTP_PCT = 96.5
const MAX_CART_ROUNDS = 6

type BattleFormat = '1v1' | '2v2' | '4-way'
type BattleMode = 'standard' | 'crazy' | 'terminal'
type ShelfFilter = 'arena' | 'weapon' | 'custom' | 'all'
type BattlePhase = 'lobby' | 'spinning' | 'round-pause' | 'finished'

interface ContenderPull {
  roundIndex: number
  caseName: string
  rolled: RolledSkinDrop
  drop: CaseDrop
  reelItems: CaseReelItem[]
  selectedIdx: number
}

interface ContenderSeat {
  id: string
  name: string
  tag: string
  isHuman: boolean
  team?: 'A' | 'B'
  accentHex: string
  pulls: ContenderPull[]
  totalValueGc: number
  lastRoundValueGc: number
}

interface BattleSettlement {
  winnerIds: string[]
  winningTeam?: 'A' | 'B' | 'tie'
  totalPotGc: number
  humanWon: boolean
  humanPayoutGc: number
  mode: BattleMode
  format: BattleFormat
  winningScoreGc: number
  potPulls: ContenderPull[]
}

const BOT_PROFILES = [
  { name: 'KestrelBot', tag: 'PRO', accentHex: '#38bdf8' },
  { name: 'ViperBot', tag: 'AWP', accentHex: '#f59e0b' },
  { name: 'FrostBot', tag: 'IGL', accentHex: '#ec4899' },
] as const

const FORMAT_META: ReadonlyArray<{
  id: BattleFormat
  label: string
  seats: number
  subtitle: string
}> = [
  { id: '1v1', label: '1v1 Duel', seats: 2, subtitle: '2 Lanes · 2× Pot' },
  { id: '2v2', label: '2v2 Teams', seats: 4, subtitle: 'Alpha vs Bravo' },
  { id: '4-way', label: '4-Way FFA', seats: 4, subtitle: '4 Lanes · 4× Pot' },
]

const MODE_META: ReadonlyArray<{
  id: BattleMode
  label: string
  badge: string
  description: string
  accent: string
}> = [
  {
    id: 'standard',
    label: 'Standard',
    badge: 'HIGHEST WINS',
    description: 'Highest cumulative Virtual GC pull value sweeps the entire arena pot.',
    accent: '#00e701',
  },
  {
    id: 'crazy',
    label: 'Crazy',
    badge: 'LOWEST WINS',
    description: 'Inverted chaos! The lowest cumulative GC total wins the entire pot.',
    accent: '#f43f5e',
  },
  {
    id: 'terminal',
    label: 'Terminal',
    badge: 'FINAL ROUND',
    description: 'Only the final case unboxed decides who claims the entire multi-round pot.',
    accent: '#f59e0b',
  },
]

// Calibrated 96.5% RTP fallback CS2 cases so the arena is always playable instantly
const FALLBACK_CASES: CsCaseDef[] = [
  {
    id: 'arena-kilowatt-96',
    name: 'Kilowatt Arena Case',
    image: '',
    description: 'Calibrated 96.5% RTP arena battle case featuring Covert rifles & Kukri Gold.',
    mode: 'custom',
    category: 'arena',
    containerCategory: 'custom',
    tier: 'budget',
    openPriceGc: 10,
    evGc: 9.65,
    rtpPct: 96.5,
    priceSource: 'arena-calibrated',
    items: [
      {
        id: 'ak-fb-1',
        name: 'Nova | Dark Sigil',
        image: '',
        rarity: 'Mil-Spec Grade',
        color: '#4b69ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.7,
        wear: 'FT',
        dropPct: 54,
        medianValueGc: 3.5,
        valueGc: 3.5,
      },
      {
        id: 'ak-fb-2',
        name: 'M4A4 | Etch Lord',
        image: '',
        rarity: 'Restricted',
        color: '#8847ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.9,
        wear: 'MW',
        dropPct: 28,
        medianValueGc: 8.2,
        valueGc: 8.2,
      },
      {
        id: 'ak-fb-3',
        name: 'USP-S | Jawbreaker',
        image: '',
        rarity: 'Classified',
        color: '#d32ce6',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.8,
        wear: 'MW',
        dropPct: 12,
        medianValueGc: 19.5,
        valueGc: 19.5,
      },
      {
        id: 'ak-fb-4',
        name: 'AK-47 | Inheritance',
        image: '',
        rarity: 'Covert',
        color: '#eb4b4b',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.65,
        wear: 'FN',
        dropPct: 5,
        medianValueGc: 48,
        valueGc: 48,
      },
      {
        id: 'ak-fb-5',
        name: '★ Kukri Knife | Fade',
        image: '',
        rarity: 'Extraordinary',
        color: '#e4ae39',
        isRare: true,
        minFloat: 0,
        maxFloat: 0.08,
        wear: 'FN',
        dropPct: 1,
        medianValueGc: 72.4,
        valueGc: 72.4,
      },
    ],
  },
  {
    id: 'arena-covert-clash-96',
    name: 'Covert Rifle Clash',
    image: '',
    description: 'High-impact 96.5% RTP arena case loaded with Classified & Covert rifles.',
    mode: 'custom',
    category: 'arena',
    containerCategory: 'custom',
    tier: 'mid',
    openPriceGc: 25,
    evGc: 24.13,
    rtpPct: 96.5,
    priceSource: 'arena-calibrated',
    items: [
      {
        id: 'cc-fb-1',
        name: 'Glock-18 | Vogue',
        image: '',
        rarity: 'Mil-Spec Grade',
        color: '#4b69ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.75,
        wear: 'FT',
        dropPct: 48,
        medianValueGc: 8,
        valueGc: 8,
      },
      {
        id: 'cc-fb-2',
        name: 'AK-47 | Slate',
        image: '',
        rarity: 'Restricted',
        color: '#8847ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.9,
        wear: 'MW',
        dropPct: 28,
        medianValueGc: 18,
        valueGc: 18,
      },
      {
        id: 'cc-fb-3',
        name: 'M4A1-S | Printstream',
        image: '',
        rarity: 'Classified',
        color: '#d32ce6',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.8,
        wear: 'FT',
        dropPct: 15,
        medianValueGc: 42,
        valueGc: 42,
      },
      {
        id: 'cc-fb-4',
        name: 'AWP | Wildfire',
        image: '',
        rarity: 'Covert',
        color: '#eb4b4b',
        isRare: false,
        minFloat: 0.01,
        maxFloat: 0.7,
        wear: 'MW',
        dropPct: 7,
        medianValueGc: 85,
        valueGc: 85,
      },
      {
        id: 'cc-fb-5',
        name: '★ Butterfly Knife | Doppler',
        image: '',
        rarity: 'Extraordinary',
        color: '#e4ae39',
        isRare: true,
        minFloat: 0,
        maxFloat: 0.08,
        wear: 'FN',
        dropPct: 2,
        medianValueGc: 150,
        valueGc: 150,
      },
    ],
  },
  {
    id: 'arena-gold-vault-96',
    name: 'Gold Knife Vault',
    image: '',
    description: 'High-roller 96.5% RTP arena vault with boosted Gold Knife & Gloves chase.',
    mode: 'custom',
    category: 'arena',
    containerCategory: 'custom',
    tier: 'high',
    openPriceGc: 75,
    evGc: 72.38,
    rtpPct: 96.5,
    priceSource: 'arena-calibrated',
    items: [
      {
        id: 'gv-fb-1',
        name: 'Desert Eagle | Printstream',
        image: '',
        rarity: 'Restricted',
        color: '#8847ff',
        isRare: false,
        minFloat: 0,
        maxFloat: 0.8,
        wear: 'MW',
        dropPct: 50,
        medianValueGc: 28,
        valueGc: 28,
      },
      {
        id: 'gv-fb-2',
        name: 'AK-47 | Asiimov',
        image: '',
        rarity: 'Classified',
        color: '#d32ce6',
        isRare: false,
        minFloat: 0.05,
        maxFloat: 0.7,
        wear: 'MW',
        dropPct: 28,
        medianValueGc: 62,
        valueGc: 62,
      },
      {
        id: 'gv-fb-3',
        name: 'AWP | Containment Breach',
        image: '',
        rarity: 'Covert',
        color: '#eb4b4b',
        isRare: false,
        minFloat: 0,
        maxFloat: 1,
        wear: 'FN',
        dropPct: 16,
        medianValueGc: 135,
        valueGc: 135,
      },
      {
        id: 'gv-fb-4',
        name: '★ Karambit | Gamma Doppler',
        image: '',
        rarity: 'Extraordinary',
        color: '#e4ae39',
        isRare: true,
        minFloat: 0,
        maxFloat: 0.08,
        wear: 'FN',
        dropPct: 6,
        medianValueGc: 323.6,
        valueGc: 323.6,
      },
    ],
  },
]

// ---------------------------------------------------------------------------
// Rarity Color & Helper Functions
// ---------------------------------------------------------------------------

function resolveRarityColorHex(rarity?: string, isRare?: boolean, fallback?: string): string {
  if (isRare) return '#e4ae39'
  const r = String(rarity ?? '').toLowerCase()
  if (r.includes('extraordinary') || r.includes('contraband') || r.includes('gold')) return '#e4ae39'
  if (r.includes('covert')) return '#eb4b4b'
  if (r.includes('classified') || r.includes('exotic')) return '#d32ce6'
  if (r.includes('restricted') || r.includes('remarkable')) return '#8847ff'
  if (r.includes('mil-spec') || r.includes('high grade')) return '#4b69ff'
  if (r.includes('industrial')) return '#5e98d9'
  if (r.includes('consumer')) return '#b0c3d9'
  return fallback && fallback.startsWith('#') ? fallback : '#4b69ff'
}

function hexToNumber(hex: string): number {
  const clean = hex.replace('#', '').trim()
  const parsed = Number.parseInt(clean, 16)
  return Number.isFinite(parsed) ? parsed : 0x4b69ff
}

function rarityTierLabel(rarity?: string, isRare?: boolean): string {
  if (isRare) return 'Gold ★'
  const r = String(rarity ?? '').toLowerCase()
  if (r.includes('covert')) return 'Covert'
  if (r.includes('classified')) return 'Classified'
  if (r.includes('restricted')) return 'Restricted'
  if (r.includes('mil-spec')) return 'Mil-Spec'
  if (r.includes('industrial')) return 'Industrial'
  return 'Consumer'
}

function buildSeats(format: BattleFormat): ContenderSeat[] {
  if (format === '1v1') {
    return [
      {
        id: 'seat-you',
        name: 'You',
        tag: 'HOST',
        isHuman: true,
        accentHex: '#00e701',
        pulls: [],
        totalValueGc: 0,
        lastRoundValueGc: 0,
      },
      {
        id: 'seat-bot-1',
        name: BOT_PROFILES[0].name,
        tag: BOT_PROFILES[0].tag,
        isHuman: false,
        accentHex: BOT_PROFILES[0].accentHex,
        pulls: [],
        totalValueGc: 0,
        lastRoundValueGc: 0,
      },
    ]
  }
  if (format === '2v2') {
    return [
      {
        id: 'seat-you',
        name: 'You',
        tag: 'ALPHA',
        isHuman: true,
        team: 'A',
        accentHex: '#00e701',
        pulls: [],
        totalValueGc: 0,
        lastRoundValueGc: 0,
      },
      {
        id: 'seat-bot-1',
        name: BOT_PROFILES[0].name,
        tag: 'ALPHA',
        isHuman: false,
        team: 'A',
        accentHex: '#22d3ee',
        pulls: [],
        totalValueGc: 0,
        lastRoundValueGc: 0,
      },
      {
        id: 'seat-bot-2',
        name: BOT_PROFILES[1].name,
        tag: 'BRAVO',
        isHuman: false,
        team: 'B',
        accentHex: '#f59e0b',
        pulls: [],
        totalValueGc: 0,
        lastRoundValueGc: 0,
      },
      {
        id: 'seat-bot-3',
        name: BOT_PROFILES[2].name,
        tag: 'BRAVO',
        isHuman: false,
        team: 'B',
        accentHex: '#f43f5e',
        pulls: [],
        totalValueGc: 0,
        lastRoundValueGc: 0,
      },
    ]
  }
  return [
    {
      id: 'seat-you',
      name: 'You',
      tag: 'HOST',
      isHuman: true,
      accentHex: '#00e701',
      pulls: [],
      totalValueGc: 0,
      lastRoundValueGc: 0,
    },
    ...BOT_PROFILES.map((bot, idx) => ({
      id: `seat-bot-${idx + 1}`,
      name: bot.name,
      tag: bot.tag,
      isHuman: false,
      accentHex: bot.accentHex,
      pulls: [],
      totalValueGc: 0,
      lastRoundValueGc: 0,
    })),
  ]
}

function buildReelItemsForCase(
  caseDef: CsCaseDef,
  winningDrop: RolledSkinDrop,
): { reelItems: CaseReelItem[]; selectedIdx: number } {
  const baseItems: CaseReelItem[] = caseDef.items.slice(0, 18).map((it) => {
    const hex = resolveRarityColorHex(it.rarity, it.isRare, it.color)
    return {
      id: it.id,
      label: it.name,
      rarity: it.rarity,
      color: hexToNumber(hex),
      image: it.image,
      valueGc: round2(it.valueGc || it.medianValueGc || 1),
    }
  })

  const winHex = resolveRarityColorHex(winningDrop.rarity, winningDrop.isRare, winningDrop.color)
  const winnerReelItem: CaseReelItem = {
    id: `win-${winningDrop.item.id}-${winningDrop.fairness.nonce}`,
    label: `${winningDrop.statTrak ? 'ST™ ' : ''}${winningDrop.name} (${winningDrop.wearShort})`,
    rarity: winningDrop.rarity,
    color: hexToNumber(winHex),
    image: winningDrop.image || winningDrop.item.image,
    valueGc: round2(winningDrop.valueGc),
  }

  const combined = [...baseItems, winnerReelItem]
  return {
    reelItems: combined,
    selectedIdx: combined.length - 1,
  }
}

/**
 * Calibrate a real loaded CS2 Weapon Case into a 96.5% RTP Arena Case
 * preserving all real CS2 skin names, images, floats, and rarities.
 */
function calibrateCaseForArena(source: CsCaseDef, prices: CsPricesIndex | null): CsCaseDef {
  const { evGc } = computeCaseEv(source, prices)
  const safeEv = evGc > 0 ? evGc : Math.max(2, source.openPriceGc * 0.965)
  const calibratedPrice = round2(Math.max(1, safeEv / (BASE_ARENA_RTP_PCT / 100)))
  return {
    ...source,
    id: `arena-${source.id}`,
    name: `${source.name} · 96.5%`,
    openPriceGc: calibratedPrice,
    evGc: round2(safeEv),
    rtpPct: BASE_ARENA_RTP_PCT,
    priceSource: 'arena-calibrated',
  }
}

function resolveArenaBattle(
  seats: readonly ContenderSeat[],
  format: BattleFormat,
  mode: BattleMode,
): BattleSettlement {
  const totalPotGc = round2(seats.reduce((sum, s) => sum + s.totalValueGc, 0))
  const potPulls = seats.flatMap((s) => s.pulls)

  const scoreOf = (seat: ContenderSeat) =>
    mode === 'terminal' ? seat.lastRoundValueGc : seat.totalValueGc

  if (format === '2v2') {
    const teamA = seats.filter((s) => s.team === 'A')
    const teamB = seats.filter((s) => s.team === 'B')
    const scoreA = round2(teamA.reduce((sum, s) => sum + scoreOf(s), 0))
    const scoreB = round2(teamB.reduce((sum, s) => sum + scoreOf(s), 0))

    let winningTeam: 'A' | 'B' | 'tie' = 'tie'
    if (Math.abs(scoreA - scoreB) >= 0.01) {
      if (mode === 'crazy') {
        winningTeam = scoreA < scoreB ? 'A' : 'B'
      } else {
        winningTeam = scoreA > scoreB ? 'A' : 'B'
      }
    }

    const winners =
      winningTeam === 'A' ? teamA : winningTeam === 'B' ? teamB : [...teamA, ...teamB]
    const perWinner = winners.length > 0 ? round2(totalPotGc / winners.length) : 0
    const humanWon = winners.some((w) => w.isHuman)
    return {
      winnerIds: winners.map((w) => w.id),
      winningTeam,
      totalPotGc,
      humanWon,
      humanPayoutGc: humanWon ? perWinner : 0,
      mode,
      format,
      winningScoreGc:
        winningTeam === 'A' ? scoreA : winningTeam === 'B' ? scoreB : scoreA,
      potPulls,
    }
  }

  const scores = seats.map((s) => scoreOf(s))
  const bestScore = mode === 'crazy' ? Math.min(...scores) : Math.max(...scores)
  const winners = seats.filter((s) => Math.abs(scoreOf(s) - bestScore) < 0.01)
  const perWinner = winners.length > 0 ? round2(totalPotGc / winners.length) : 0
  const humanWon = winners.some((w) => w.isHuman)

  return {
    winnerIds: winners.map((w) => w.id),
    totalPotGc,
    humanWon,
    humanPayoutGc: humanWon ? perWinner : 0,
    mode,
    format,
    winningScoreGc: round2(bestScore),
    potPulls,
  }
}

// ---------------------------------------------------------------------------
// Case Card Thumbnail Helper
// ---------------------------------------------------------------------------

function CaseThumb({ src, alt, className = 'h-10 w-10' }: { src?: string; alt: string; className?: string }) {
  const url = resolveCaseImageUrl(src)
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [url])

  if (!url || failed) {
    return (
      <div className={`grid shrink-0 place-items-center rounded-lg border border-amber-400/35 bg-amber-500/12 ${className}`}>
        <Package className="h-5 w-5 text-amber-300" />
      </div>
    )
  }
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`shrink-0 object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.6)] ${className}`}
    />
  )
}

// ---------------------------------------------------------------------------
// Main Component: CaseBattlesGame
// ---------------------------------------------------------------------------

export function CaseBattlesGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const storeReduced = useWalletStore((s) => s.reducedMotion)
  const addCaseDrop = useWalletStore((s) => s.addCaseDrop)
  const recordContainerOpen = useWalletStore((s) => s.recordContainerOpen)
  const osReduced = useReducedMotion()
  const reducedMotion = Boolean(osReduced || storeReduced)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_ARENA_RTP_PCT, oddsMode)

  const [bundle, setBundle] = useState<AllContainersBundle | null>(null)
  const [pricesIndex, setPricesIndex] = useState<CsPricesIndex | null>(null)
  const [shelfFilter, setShelfFilter] = useState<ShelfFilter>('arena')
  const [searchQuery, setSearchQuery] = useState('')

  const [format, setFormat] = useState<BattleFormat>('1v1')
  const [mode, setMode] = useState<BattleMode>('standard')
  const [cart, setCart] = useState<CsCaseDef[]>(() => [FALLBACK_CASES[0], FALLBACK_CASES[1]])

  const [phase, setPhase] = useState<BattlePhase>('lobby')
  const [battleNonce, setBattleNonce] = useState<number>(1)
  const [activeRoundIdx, setActiveRoundIdx] = useState<number>(0)
  const [seats, setSeats] = useState<ContenderSeat[]>(() => buildSeats('1v1'))
  const [currentRoundPulls, setCurrentRoundPulls] = useState<Record<string, ContenderPull>>({})
  const [settlement, setSettlement] = useState<BattleSettlement | null>(null)
  const [stashedToArmory, setStashedToArmory] = useState(false)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const timersRef = useRef<number[]>([])

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id)
      fn()
    }, ms)
    timersRef.current.push(id)
    return id
  }, [])

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  // Load real GamPo CS2 case & skin pools + live Buff163 price index
  useEffect(() => {
    let cancelled = false
    Promise.all([loadAllContainers(), loadCsPricesIndex()])
      .then(([loadedBundle, loadedPrices]) => {
        if (cancelled) return
        setBundle(loadedBundle)
        setPricesIndex(loadedPrices)

        // Upgrade initial cart to real CS2 cases with images & 96.5% calibration!
        const realPool = loadedBundle.custom.length
          ? loadedBundle.custom
          : loadedBundle.cases.map((c) => calibrateCaseForArena(c, loadedPrices))
        if (realPool.length >= 2) {
          setCart((prev) =>
            prev.every((c) => c.id.startsWith('arena-'))
              ? [realPool[0], realPool[Math.min(1, realPool.length - 1)], realPool[Math.min(2, realPool.length - 1)]]
              : prev,
          )
        }
      })
      .catch(() => {
        // Fallback cases stay active cleanly
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Sync lobby seats preview when switching format while idle
  useEffect(() => {
    if (phase === 'lobby') {
      setSeats(buildSeats(format))
      setCurrentRoundPulls({})
      setSettlement(null)
    }
  }, [format, phase])

  // Build shelf lists reusing GamPo's real CS2 case pools
  const arenaCalibratedCases = useMemo(() => {
    if (!bundle) return FALLBACK_CASES
    const fromWeapon = bundle.cases.slice(0, 12).map((c) => calibrateCaseForArena(c, pricesIndex))
    const fromCustom = bundle.custom.slice(0, 10)
    const merged = [...fromCustom, ...fromWeapon]
    return merged.length > 0 ? merged : FALLBACK_CASES
  }, [bundle, pricesIndex])

  const filteredShelfCases = useMemo(() => {
    let list: CsCaseDef[] = arenaCalibratedCases
    if (shelfFilter === 'weapon') {
      list = bundle?.cases.length ? bundle.cases : FALLBACK_CASES
    } else if (shelfFilter === 'custom') {
      list = bundle?.custom.length ? bundle.custom : FALLBACK_CASES
    } else if (shelfFilter === 'all') {
      list = bundle ? [...arenaCalibratedCases, ...bundle.cases] : FALLBACK_CASES
    }

    const q = searchQuery.trim().toLowerCase()
    const filtered = q ? list.filter((c) => c.name.toLowerCase().includes(q)) : list
    return filtered.slice(0, 24)
  }, [arenaCalibratedCases, bundle, searchQuery, shelfFilter])

  const isRunning = phase === 'spinning' || phase === 'round-pause'
  const contenderCount = format === '1v1' ? 2 : 4
  const entryCostGc = useMemo(
    () => round2(cart.reduce((sum, c) => sum + c.openPriceGc, 0)),
    [cart],
  )
  const estimatedPotGc = round2(entryCostGc * contenderCount)
  const canStartBattle = !isRunning && cart.length >= 1 && entryCostGc > 0 && entryCostGc <= balance

  // ---------------------------------------------------------------------------
  // Cart Builder Actions
  // ---------------------------------------------------------------------------

  const addCaseToCart = useCallback(
    (caseDef: CsCaseDef) => {
      if (isRunning || cart.length >= MAX_CART_ROUNDS) return
      playSound('click')
      triggerHaptic('tap')
      setCart((prev) => [...prev, caseDef])
      if (phase === 'finished') {
        setPhase('lobby')
        setSettlement(null)
      }
    },
    [cart.length, isRunning, phase],
  )

  const removeCaseAt = useCallback(
    (idx: number) => {
      if (isRunning) return
      playSound('click')
      setCart((prev) => prev.filter((_, i) => i !== idx))
    },
    [isRunning],
  )

  const clearCart = useCallback(() => {
    if (isRunning) return
    playSound('click')
    setCart([])
  }, [isRunning])

  const applyPreset = useCallback(
    (preset: 'starter3' | 'rifles4' | 'knife6') => {
      if (isRunning) return
      playSound('click')
      triggerHaptic('tap')
      const pool = arenaCalibratedCases.length ? arenaCalibratedCases : FALLBACK_CASES
      const sortedAsc = [...pool].sort((a, b) => a.openPriceGc - b.openPriceGc)
      const sortedDesc = [...pool].sort((a, b) => b.openPriceGc - a.openPriceGc)

      if (preset === 'starter3') {
        setCart([
          sortedAsc[0],
          sortedAsc[Math.min(1, sortedAsc.length - 1)],
          sortedAsc[Math.min(2, sortedAsc.length - 1)],
        ])
      } else if (preset === 'rifles4') {
        const mid = Math.floor(sortedAsc.length / 2)
        setCart([
          sortedAsc[Math.max(0, mid - 1)],
          sortedAsc[mid],
          sortedAsc[Math.min(sortedAsc.length - 1, mid + 1)],
          sortedAsc[Math.min(sortedAsc.length - 1, mid + 2)],
        ])
      } else {
        setCart(
          Array.from({ length: 6 }, (_, i) => sortedDesc[i % sortedDesc.length]),
        )
      }
      if (phase === 'finished') {
        setPhase('lobby')
        setSettlement(null)
      }
    },
    [arenaCalibratedCases, isRunning, phase],
  )

  // ---------------------------------------------------------------------------
  // Battle Execution Loop (Synchronized Multi-Lane Horizontal Reels)
  // ---------------------------------------------------------------------------

  const startBattle = useCallback(() => {
    if (!canStartBattle) return
    const queue = [...cart]
    const totalStake = round2(queue.reduce((s, c) => s + c.openPriceGc, 0))
    if (totalStake <= 0 || !walletStore.getState().placeStake(totalStake, GAME_SLUG)) {
      playSound('lose')
      return
    }

    clearTimers()
    const freshSeats = buildSeats(format)
    const runId = battleNonce + 1
    setBattleNonce(runId)
    setSettlement(null)
    setStashedToArmory(false)
    setBigWin(null)
    setSeats(freshSeats)
    setActiveRoundIdx(0)
    setPhase('spinning')

    const spinDurationMs = reducedMotion ? 360 : turboMode ? 1150 : 2350
    const pauseBetweenRoundsMs = reducedMotion ? 220 : turboMode ? 480 : 920

    // Pre-roll every round cleanly with provably fair RNG while revealing round-by-round
    const runningSeats: ContenderSeat[] = freshSeats.map((s) => ({ ...s, pulls: [] }))

    const executeRound = (rIdx: number) => {
      const roundCase = queue[rIdx]
      if (!roundCase) return

      setActiveRoundIdx(rIdx)
      setPhase('spinning')
      playSound('caseOpen')
      triggerHaptic('spinKick')

      const roundPullMap: Record<string, ContenderPull> = {}
      let hasGold = false
      let hasRare = false

      for (let sIdx = 0; sIdx < runningSeats.length; sIdx += 1) {
        const seat = runningSeats[sIdx]
        const rolledRaw = rollCaseDrop(
          roundCase,
          `case-battles:${runId}:r${rIdx}:${seat.id}`,
          pricesIndex,
        )

        // Apply Odds Mode boost cleanly to human/arena valuation only when oddsMode > strict
        const adjustedVal = round2(
          seat.isHuman
            ? oddsPayoutMultiplier(rolledRaw.valueGc, BASE_ARENA_RTP_PCT / 100)
            : rolledRaw.valueGc,
        )
        const rolled: RolledSkinDrop = { ...rolledRaw, valueGc: adjustedVal }
        const drop = rolledDropToCaseDrop(rolled, roundCase.id)
        const { reelItems, selectedIdx } = buildReelItemsForCase(roundCase, rolled)

        if (rolled.isRare) hasGold = true
        else if (
          rolled.rarity.toLowerCase().includes('covert') ||
          rolled.rarity.toLowerCase().includes('classified')
        ) {
          hasRare = true
        }

        roundPullMap[seat.id] = {
          roundIndex: rIdx,
          caseName: roundCase.name,
          rolled,
          drop,
          reelItems,
          selectedIdx,
        }
      }

      setCurrentRoundPulls(roundPullMap)

      // Settle round visuals when synchronized reels land
      scheduleTimer(() => {
        for (let sIdx = 0; sIdx < runningSeats.length; sIdx += 1) {
          const seat = runningSeats[sIdx]
          const pull = roundPullMap[seat.id]
          if (!pull) continue
          seat.pulls = [...seat.pulls, pull]
          seat.lastRoundValueGc = round2(pull.rolled.valueGc)
          seat.totalValueGc = round2(seat.totalValueGc + pull.rolled.valueGc)
        }

        setSeats(runningSeats.map((s) => ({ ...s, pulls: [...s.pulls] })))
        setPhase('round-pause')

        if (hasGold) {
          playSound('caseKnife')
          triggerHaptic('bigWin')
          confetti({ particleCount: 75, spread: 70, origin: { y: 0.55 } })
        } else if (hasRare) {
          playSound('caseRare')
          triggerHaptic('win')
        } else {
          playSound('drop')
          triggerHaptic('reelStop')
        }

        // Next round OR final arena settlement
        if (rIdx + 1 < queue.length) {
          scheduleTimer(() => executeRound(rIdx + 1), pauseBetweenRoundsMs)
        } else {
          scheduleTimer(() => {
            const finalResult = resolveArenaBattle(runningSeats, format, mode)
            setSettlement(finalResult)
            setPhase('finished')

            const mult = totalStake > 0 ? round2(finalResult.humanPayoutGc / totalStake) : 0
            const humanSeat = runningSeats.find((s) => s.isHuman)
            recordContainerOpen(
              totalStake,
              (humanSeat?.pulls ?? []).map((p) => p.drop),
            )

            if (finalResult.humanWon && finalResult.humanPayoutGc > 0) {
              walletStore.getState().creditReturn(finalResult.humanPayoutGc, GAME_SLUG, {
                format,
                mode,
                rounds: queue.length,
                potGc: finalResult.totalPotGc,
                multiplier: mult,
              })

              if (mult >= 3 || finalResult.humanPayoutGc >= 100) {
                playSound('bigwin')
                triggerHaptic('bigWin')
                confetti({ particleCount: 130, spread: 85, origin: { y: 0.52 } })
                setBigWin({
                  amount: finalResult.humanPayoutGc,
                  multiplier: mult,
                  hitContext: `CASE BATTLE ${format.toUpperCase()} VICTORY`,
                  hitSubdetail: `${mode.toUpperCase()} MODE · ${queue.length} Rounds · Total Pot ${formatCredits(finalResult.totalPotGc)}`,
                })
              } else {
                playSound('win')
                triggerHaptic('win')
                confetti({ particleCount: 65, spread: 68, origin: { y: 0.56 } })
              }
            } else {
              playSound('lose')
              triggerHaptic('reelStop')
            }

            setResults((prev) =>
              [
                {
                  id: `cb-${Date.now().toString(36)}-${runId}`,
                  game: GAME_SLUG,
                  stake: totalStake,
                  payout: finalResult.humanPayoutGc,
                  net: round2(finalResult.humanPayoutGc - totalStake),
                  multiplier: mult,
                  won: finalResult.humanWon,
                  createdAt: Date.now(),
                  meta: {
                    format,
                    mode,
                    rounds: queue.length,
                    totalPotGc: finalResult.totalPotGc,
                  },
                },
                ...prev,
              ].slice(0, 15),
            )
          }, pauseBetweenRoundsMs)
        }
      }, spinDurationMs + 160)
    }

    executeRound(0)
  }, [
    battleNonce,
    canStartBattle,
    cart,
    clearTimers,
    format,
    mode,
    pricesIndex,
    recordContainerOpen,
    reducedMotion,
    scheduleTimer,
    turboMode,
  ])

  const handleStashWinningDrops = useCallback(() => {
    if (!settlement || !settlement.humanWon || stashedToArmory) return
    settlement.potPulls.forEach((p) => addCaseDrop(p.drop))
    setStashedToArmory(true)
    playSound('cashout')
    triggerHaptic('win')
  }, [addCaseDrop, settlement, stashedToArmory])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (canStartBattle) startBattle()
  }, Boolean(bigWin) || canStartBattle)

  // Live leader calculation for scoreboard crowns
  const leaderSeatIds = useMemo(() => {
    const hasPulls = seats.some((s) => s.pulls.length > 0)
    if (!hasPulls) return new Set<string>()
    const scoreOf = (s: ContenderSeat) => (mode === 'terminal' ? s.lastRoundValueGc : s.totalValueGc)
    if (format === '2v2') {
      const a = seats.filter((s) => s.team === 'A').reduce((sum, s) => sum + scoreOf(s), 0)
      const b = seats.filter((s) => s.team === 'B').reduce((sum, s) => sum + scoreOf(s), 0)
      if (Math.abs(a - b) < 0.01) return new Set<string>()
      const winTeam = mode === 'crazy' ? (a < b ? 'A' : 'B') : a > b ? 'A' : 'B'
      return new Set(seats.filter((s) => s.team === winTeam).map((s) => s.id))
    }
    const vals = seats.map(scoreOf)
    const best = mode === 'crazy' ? Math.min(...vals) : Math.max(...vals)
    return new Set(seats.filter((s) => Math.abs(scoreOf(s) - best) < 0.01).map((s) => s.id))
  }, [format, mode, seats])

  const teamAScore = useMemo(
    () =>
      round2(
        seats
          .filter((s) => s.team === 'A')
          .reduce((sum, s) => sum + (mode === 'terminal' ? s.lastRoundValueGc : s.totalValueGc), 0),
      ),
    [mode, seats],
  )
  const teamBScore = useMemo(
    () =>
      round2(
        seats
          .filter((s) => s.team === 'B')
          .reduce((sum, s) => sum + (mode === 'terminal' ? s.lastRoundValueGc : s.totalValueGc), 0),
      ),
    [mode, seats],
  )

  const liveTotalPotGc = useMemo(
    () => round2(seats.reduce((sum, s) => sum + s.totalValueGc, 0)),
    [seats],
  )

  const activeRoundCase = cart[activeRoundIdx] ?? cart[0] ?? FALLBACK_CASES[0]
  const spinDurationMs = reducedMotion ? 360 : turboMode ? 1150 : 2350

  const isFinalRoundActive = isRunning && cart.length > 0 && activeRoundIdx >= cart.length - 1

  const hostMood: TableHostMood = useMemo(() => {
    if (isFinalRoundActive) return 'tension'
    if (isRunning) return 'deal'
    if (phase === 'finished' && settlement) {
      if (settlement.humanWon) {
        const mult = entryCostGc > 0 ? settlement.humanPayoutGc / entryCostGc : 0
        return mult >= 3 ? 'bigwin' : 'win'
      }
      return 'bust'
    }
    return 'idle'
  }, [entryCostGc, isFinalRoundActive, isRunning, phase, settlement])

  const hostCallout = useMemo(() => {
    if (isFinalRoundActive) return 'FINAL CASE DECIDER!'
    if (isRunning) return 'UNBOXING POT LIVE!'
    if (phase === 'finished' && settlement) {
      if (settlement.humanWon) {
        const mult = entryCostGc > 0 ? settlement.humanPayoutGc / entryCostGc : 0
        return mult >= 3
          ? `VAULT JACKPOT! SWEPT ${formatCredits(settlement.totalPotGc)} POT!`
          : `ARENA WIN! CLAIMED ${formatCredits(settlement.humanPayoutGc)} POT!`
      }
      return 'OPPONENT SWEPT — REMATCH!'
    }
    return 'LOAD CASES & CHALLENGE!'
  }, [entryCostGc, isFinalRoundActive, isRunning, phase, settlement])

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock results={results}>
      <div className="relative flex w-full min-w-0 max-w-full flex-col gap-3 overflow-x-clip text-slate-100">
        {/* TOP ARENA HEADER BAR */}
        <div className="flex w-full min-w-0 max-w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/25 bg-gradient-to-r from-[#0b1322] via-[#101829] to-[#1c1020] p-3 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-400/45 bg-gradient-to-br from-amber-500/25 to-rose-500/25 text-amber-300 shadow-[0_0_16px_rgba(245,158,11,0.28)]">
              <Swords className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate text-sm font-black tracking-tight text-white sm:text-base">
                  CS2 Case Battles Arena
                </h2>
                <span className="rounded-full border border-emerald-400/45 bg-emerald-500/15 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-emerald-300">
                  {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
                </span>
              </div>
              <p className="text-[11px] font-medium text-slate-400">
                Synchronized multi-lane CS2 skin unboxing · Winner-takes-all Virtual GC pot
              </p>
            </div>
          </div>

          <div className="flex w-full min-w-0 max-w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
            <Live2DTableHost
              hostId="vault"
              mood={hostMood}
              callout={hostCallout}
              compact
              className="w-full min-w-0 max-w-full sm:w-auto sm:max-w-[290px]"
            />

            <div className="flex flex-wrap items-center gap-2 text-xs font-black tabular-nums">
              <div className="rounded-xl border border-white/10 bg-slate-950/70 px-3 py-1.5">
                <span className="block text-[9px] uppercase tracking-wider text-slate-400">Entry</span>
                <span className="text-white">{formatCredits(entryCostGc)}</span>
              </div>
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-1.5">
                <span className="block text-[9px] uppercase tracking-wider text-amber-300">
                  {phase === 'lobby' ? 'Est. Pot' : 'Live Pot'}
                </span>
                <span className="text-amber-200">
                  {formatCredits(phase === 'lobby' ? estimatedPotGc : liveTotalPotGc)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* BATTLE CONFIGURATION STRIP: Format (1v1 / 2v2 / 4-Way) + Mode (Standard / Crazy / Terminal) */}
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {/* Format Selector */}
          <div className="rounded-2xl border border-white/10 bg-[#0b1522]/90 p-2.5">
            <span className="mb-1.5 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
              <Users className="h-3.5 w-3.5 text-cyan-300" /> Battle Format
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {FORMAT_META.map((f) => {
                const active = format === f.id
                return (
                  <button
                    key={f.id}
                    type="button"
                    disabled={isRunning}
                    onClick={() => {
                      playSound('click')
                      triggerHaptic('tap')
                      setFormat(f.id)
                    }}
                    className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition active:scale-[0.98] disabled:opacity-45 ${
                      active
                        ? 'border-cyan-400 bg-cyan-500/20 text-white shadow-[0_0_16px_rgba(34,211,238,0.28)]'
                        : 'border-white/10 bg-slate-950/60 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <span className="text-xs font-black">{f.label}</span>
                    <span className="text-[9.5px] font-semibold text-slate-400">{f.subtitle}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Mode Selector */}
          <div className="rounded-2xl border border-white/10 bg-[#0b1522]/90 p-2.5">
            <span className="mb-1.5 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
              <Flame className="h-3.5 w-3.5 text-amber-300" /> Ruleset Mode
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {MODE_META.map((m) => {
                const active = mode === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isRunning}
                    onClick={() => {
                      playSound('click')
                      triggerHaptic('tap')
                      setMode(m.id)
                    }}
                    style={
                      active
                        ? {
                            borderColor: m.accent,
                            backgroundColor: `${m.accent}22`,
                            boxShadow: `0 0 16px ${m.accent}35`,
                          }
                        : undefined
                    }
                    className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition active:scale-[0.98] disabled:opacity-45 ${
                      active
                        ? 'text-white'
                        : 'border-white/10 bg-slate-950/60 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <span className="text-xs font-black">{m.label}</span>
                    <span
                      className="text-[9px] font-black uppercase tracking-wider"
                      style={{ color: active ? m.accent : '#94a3b8' }}
                    >
                      {m.badge}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* 2v2 LIVE TEAM SCOREBOARD BAR */}
        {format === '2v2' && (
          <div className="rounded-xl border border-white/10 bg-slate-950/75 p-2.5">
            <div className="mb-1.5 flex items-center justify-between text-xs font-black tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-cyan-300">
                <Shield className="h-3.5 w-3.5" />
                TEAM ALPHA (You + KestrelBot): {formatCredits(teamAScore)}
              </span>
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                TEAM BRAVO (2 Bots): {formatCredits(teamBScore)}
                <Swords className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-900">
              <div
                className="h-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all duration-300"
                style={{
                  width: `${
                    teamAScore + teamBScore > 0
                      ? Math.max(8, Math.min(92, (teamAScore / (teamAScore + teamBScore)) * 100))
                      : 50
                  }%`,
                }}
              />
              <div className="h-full flex-1 bg-gradient-to-r from-amber-500 to-rose-500" />
            </div>
          </div>
        )}

        {/* SYNCHRONIZED MULTI-LANE HORIZONTAL CS2 SKIN UNBOXING ARENA */}
        <div className="rounded-2xl border border-white/12 bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.12),transparent_60%),#08111c] p-2.5 sm:p-3.5">
          {/* Round Progress Header */}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/45 bg-cyan-500/15 px-2.5 py-0.5 text-[10.5px] font-black uppercase tracking-wider text-cyan-200">
                <Zap className="h-3 w-3" />
                {phase === 'lobby'
                  ? `READY · ${cart.length} ROUND${cart.length === 1 ? '' : 'S'}`
                  : phase === 'finished'
                    ? 'BATTLE SETTLED'
                    : `ROUND ${activeRoundIdx + 1} / ${cart.length}`}
              </span>
              {activeRoundCase && (
                <span className="truncate text-xs font-bold text-slate-300">
                  {activeRoundCase.name} ({formatCredits(activeRoundCase.openPriceGc)})
                </span>
              )}
            </div>

            {/* Rarity Legend */}
            <div className="hidden items-center gap-1.5 text-[9.5px] font-bold text-slate-400 md:flex">
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#4b69ff]" />Mil-Spec</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#8847ff]" />Restricted</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#d32ce6]" />Classified</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#eb4b4b]" />Covert</span>
              <span className="inline-flex items-center gap-1 text-amber-300"><i className="h-2 w-2 rounded-full bg-[#e4ae39]" />Gold ★</span>
            </div>
          </div>

          {/* Synchronized Multi-Lane Contender Grid (2 lanes for 1v1, 4 lanes in 2x2 grid for 2v2 / 4-Way) */}
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {seats.map((seat, seatIdx) => {
              const activePull = currentRoundPulls[seat.id]
              const isLeader = leaderSeatIds.has(seat.id)
              const isWinner = settlement ? settlement.winnerIds.includes(seat.id) : false
              const displayScore =
                mode === 'terminal' && seat.pulls.length > 0
                  ? seat.lastRoundValueGc
                  : seat.totalValueGc

              // Idle preview items from current cart case
              const idleReelItems: CaseReelItem[] = activeRoundCase.items.slice(0, 12).map((it) => ({
                id: it.id,
                label: it.name,
                rarity: it.rarity,
                color: hexToNumber(resolveRarityColorHex(it.rarity, it.isRare, it.color)),
                image: it.image,
                valueGc: round2(it.valueGc || it.medianValueGc || 1),
              }))

              return (
                <div
                  key={seat.id}
                  data-battle-seat={seat.id}
                  className={`flex min-w-0 flex-col gap-2 rounded-2xl border p-2.5 transition-all ${
                    isWinner
                      ? 'border-amber-300 bg-amber-500/10 shadow-[0_0_28px_rgba(250,204,21,0.35)]'
                      : isLeader
                        ? 'border-emerald-400/65 bg-emerald-500/[0.06]'
                        : 'border-white/10 bg-[#0c1926]/90'
                  }`}
                >
                  {/* Contender Header + Live Cumulative Score */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: seat.accentHex,
                          boxShadow: `0 0 8px ${seat.accentHex}`,
                        }}
                      />
                      <span className="truncate text-xs font-black text-white">
                        {seat.name}
                      </span>
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider"
                        style={{
                          backgroundColor: `${seat.accentHex}24`,
                          color: seat.accentHex,
                        }}
                      >
                        {seat.tag}
                      </span>
                      {(isWinner || isLeader) && (
                        <Crown className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      )}
                    </div>

                    <div className="text-right tabular-nums">
                      <span className="block text-xs font-black text-emerald-300">
                        {formatCredits(seat.totalValueGc)}
                      </span>
                      {mode === 'terminal' && seat.pulls.length > 0 && (
                        <span className="block text-[9px] font-bold text-amber-300">
                          Last: {formatCredits(displayScore)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Synchronized Horizontal CS2 Skin Unboxing Reel */}
                  <PixiCaseReel
                    key={`${seat.id}-r${activeRoundIdx}-n${battleNonce}`}
                    items={activePull ? activePull.reelItems : idleReelItems}
                    spinning={phase === 'spinning' && Boolean(activePull)}
                    selectedIndex={activePull ? activePull.selectedIdx : (seatIdx * 3) % Math.max(1, idleReelItems.length)}
                    durationMs={spinDurationMs}
                    compact
                    height={132}
                    accentHex={seat.accentHex}
                    seatLabel={seat.name}
                  />

                  {/* Per-Round Unboxed Skins Strip */}
                  {seat.pulls.length > 0 && (
                    <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pt-0.5">
                      {seat.pulls.map((pull) => {
                        const hex = resolveRarityColorHex(
                          pull.rolled.rarity,
                          pull.rolled.isRare,
                          pull.rolled.color,
                        )
                        return (
                          <div
                            key={`${seat.id}-p-${pull.roundIndex}`}
                            style={{ borderColor: `${hex}88`, backgroundColor: `${hex}18` }}
                            className="flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1"
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: hex, boxShadow: `0 0 6px ${hex}` }}
                            />
                            <div className="leading-tight">
                              <span className="block max-w-[115px] truncate text-[9.5px] font-extrabold text-white">
                                {pull.rolled.statTrak ? 'ST™ ' : ''}
                                {pull.rolled.name}
                              </span>
                              <span className="flex items-center gap-1 text-[9px] font-black tabular-nums">
                                <span style={{ color: hex }}>
                                  {rarityTierLabel(pull.rolled.rarity, pull.rolled.isRare)} · {pull.rolled.wearShort}
                                </span>
                                <span className="text-emerald-300">
                                  {formatCredits(pull.rolled.valueGc)}
                                </span>
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* DRAMATIC FINAL WINNER-TAKES-ALL POT CELEBRATION BANNER */}
          <AnimatePresence>
            {phase === 'finished' && settlement && (
              <motion.div
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0 }}
                className={`mt-3 rounded-2xl border-2 p-3.5 shadow-2xl ${
                  settlement.humanWon
                    ? 'border-amber-300 bg-gradient-to-r from-emerald-950/90 via-slate-950/95 to-amber-950/85'
                    : 'border-rose-400/55 bg-gradient-to-r from-rose-950/75 via-slate-950/95 to-slate-900/90'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border ${
                        settlement.humanWon
                          ? 'border-amber-300 bg-amber-400/20 text-amber-300'
                          : 'border-rose-400/50 bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      <Trophy className="h-6 w-6" />
                    </div>
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
                        {settlement.mode.toUpperCase()} · {settlement.format.toUpperCase()} FINAL POT
                      </span>
                      <h3 className="text-base font-black text-white sm:text-lg">
                        {settlement.humanWon
                          ? `ARENA VICTORY! You Claimed ${formatCredits(settlement.humanPayoutGc)}!`
                          : `Rival Swept the ${formatCredits(settlement.totalPotGc)} Pot`}
                      </h3>
                      <p className="text-xs font-semibold text-slate-300">
                        Total Battle Pot: <strong className="text-amber-300">{formatCredits(settlement.totalPotGc)}</strong> · Winning Score: {formatCredits(settlement.winningScoreGc)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {settlement.humanWon && (
                      <button
                        type="button"
                        disabled={stashedToArmory}
                        onClick={handleStashWinningDrops}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-cyan-300/60 bg-cyan-500/20 px-3 text-xs font-black text-cyan-200 transition hover:bg-cyan-500/30 disabled:opacity-50"
                      >
                        <Sparkles className="h-4 w-4" />
                        {stashedToArmory ? 'Skins Stashed in Armory' : `Stash ${settlement.potPulls.length} Pot Skins`}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!canStartBattle}
                      onClick={startBattle}
                      className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-emerald-200/80 bg-gradient-to-r from-emerald-400 to-[#00e701] px-4 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_20px_rgba(0,231,1,0.35)] transition hover:brightness-110 active:scale-95 disabled:opacity-45"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Run Rematch · {formatCredits(entryCostGc)}
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* MULTI-CASE ROUND CART BUILDER (1-6 ROUNDS) + DESKTOP LAUNCH BAR */}
        <div className="rounded-2xl border border-white/12 bg-[#0b1522]/95 p-3">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-white">
                Battle Round Cart ({cart.length}/{MAX_CART_ROUNDS})
              </span>
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => applyPreset('starter3')}
                  className="rounded-lg border border-white/12 bg-white/[0.04] px-2 py-1 text-[10px] font-bold text-slate-200 hover:bg-white/10 disabled:opacity-40"
                >
                  Starter 3R
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => applyPreset('rifles4')}
                  className="rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-2 py-1 text-[10px] font-bold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
                >
                  Rifle Clash 4R
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => applyPreset('knife6')}
                  className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                >
                  Knife Hunt 6R
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {cart.length > 0 && (
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={clearCart}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 text-[11px] font-bold text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Clear
                </button>
              )}

              {/* Desktop Start Battle Button */}
              <button
                type="button"
                disabled={!canStartBattle}
                onClick={startBattle}
                className="hidden h-10 items-center gap-2 rounded-xl border border-emerald-200/80 bg-gradient-to-r from-emerald-400 via-[#00e701] to-amber-300 px-5 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_24px_rgba(0,231,1,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 md:inline-flex"
              >
                <Play className="h-4 w-4 fill-current" />
                {isRunning
                  ? `Unboxing R${activeRoundIdx + 1}/${cart.length}…`
                  : `Start ${format.toUpperCase()} Battle · ${formatCredits(entryCostGc)}`}
              </button>
            </div>
          </div>

          {/* 6 Round Cart Slots */}
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: MAX_CART_ROUNDS }).map((_, slotIdx) => {
              const queued = cart[slotIdx]
              const isActiveSlot = isRunning && slotIdx === activeRoundIdx
              const isDoneSlot = (isRunning && slotIdx < activeRoundIdx) || phase === 'finished'
              if (!queued) {
                return (
                  <div
                    key={`empty-slot-${slotIdx}`}
                    className="flex min-h-[60px] flex-col items-center justify-center rounded-xl border border-dashed border-white/12 bg-slate-950/35 p-2 text-center text-[10px] font-bold text-slate-500"
                  >
                    <span>Round {slotIdx + 1}</span>
                    <span className="text-[9px]">Add below</span>
                  </div>
                )
              }
              return (
                <div
                  key={`cart-slot-${slotIdx}-${queued.id}`}
                  className={`relative flex min-h-[60px] items-center gap-2 rounded-xl border p-2 transition ${
                    isActiveSlot
                      ? 'border-amber-300 bg-amber-500/18 shadow-[0_0_16px_rgba(250,204,21,0.35)]'
                      : isDoneSlot
                        ? 'border-emerald-400/45 bg-emerald-500/10'
                        : 'border-white/15 bg-slate-900/80'
                  }`}
                >
                  <CaseThumb src={queued.image} alt={queued.name} className="h-9 w-9" />
                  <div className="min-w-0 flex-1">
                    <span className="block text-[9px] font-black uppercase text-cyan-300">
                      R{slotIdx + 1}
                    </span>
                    <span className="block truncate text-[10.5px] font-extrabold text-white">
                      {queued.name}
                    </span>
                    <span className="block text-[10px] font-black text-emerald-300 tabular-nums">
                      {formatCredits(queued.openPriceGc)}
                    </span>
                  </div>
                  {!isRunning && (
                    <button
                      type="button"
                      onClick={() => removeCaseAt(slotIdx)}
                      aria-label={`Remove ${queued.name} from round ${slotIdx + 1}`}
                      className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-white/10 text-slate-300 hover:bg-rose-500/40 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* REAL CS2 CASE POOL SHELF */}
        <div className="rounded-2xl border border-white/10 bg-[#09121e]/95 p-3">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto">
              {(
                [
                  { id: 'arena', label: 'Arena 96.5% RTP' },
                  { id: 'weapon', label: 'CS2 Weapon Cases' },
                  { id: 'custom', label: 'Custom EV' },
                  { id: 'all', label: 'All Cases' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setShelfFilter(tab.id)
                  }}
                  className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black transition ${
                    shelfFilter === tab.id
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border-white/10 bg-slate-950/60 text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter CS2 cases…"
                className="h-8 w-full rounded-lg border border-white/12 bg-slate-950/80 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {filteredShelfCases.map((c) => {
              const ev = computeCaseEv(c, pricesIndex)
              const cartFull = cart.length >= MAX_CART_ROUNDS
              return (
                <button
                  key={c.id}
                  type="button"
                  disabled={isRunning || cartFull}
                  onClick={() => addCaseToCart(c)}
                  className="group flex flex-col items-center justify-between gap-1.5 rounded-xl border border-white/10 bg-[#0e1b2a]/90 p-2.5 text-center transition hover:border-cyan-400/60 hover:bg-[#132538] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <CaseThumb src={c.image} alt={c.name} className="h-12 w-12" />
                  <div className="w-full min-w-0">
                    <p className="truncate text-[11px] font-extrabold text-white">{c.name}</p>
                    <p className="mt-0.5 text-[10px] font-black text-emerald-300 tabular-nums">
                      {formatCredits(c.openPriceGc)}
                    </p>
                    <p className="text-[9px] font-bold text-slate-400 tabular-nums">
                      RTP {c.rtpPct ? c.rtpPct.toFixed(1) : ev.rtpPct.toFixed(1)}% · {c.items.length} skins
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[9.5px] font-black text-cyan-200 group-hover:bg-cyan-500/25">
                    <Plus className="h-3 w-3" /> Add Round
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* STICKY < md MOBILE 1-THUMB DOCK (0px horizontal overflow at 360px/390px) */}
        <div
          data-mobile-thumb-bar="casebattles-actions"
          className="sticky bottom-0 z-30 mt-1 flex flex-col gap-1.5 rounded-t-2xl border-t border-amber-400/35 bg-[#08111c]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.8)] backdrop-blur-md md:hidden"
        >
          <div className="grid grid-cols-3 gap-1" role="group" aria-label="Quick battle format">
            {FORMAT_META.map((f) => (
              <button
                key={`m-${f.id}`}
                type="button"
                disabled={isRunning}
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setFormat(f.id)
                }}
                className={`h-8 rounded-lg border text-[11px] font-black transition active:scale-95 disabled:opacity-45 ${
                  format === f.id
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                    : 'border-white/12 bg-black/45 text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={!canStartBattle}
            onClick={startBattle}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-emerald-200/80 bg-gradient-to-r from-emerald-400 via-[#00e701] to-amber-300 px-3 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_20px_rgba(0,231,1,0.35)] active:scale-[0.98] disabled:opacity-45"
          >
            <Swords className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {isRunning
                ? `Unboxing R${activeRoundIdx + 1}/${cart.length}…`
                : `Battle (${cart.length}R) · ${formatCredits(entryCostGc)}`}
            </span>
          </button>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="case-battles"
        gameTitle="CS2 Case Battles Arena"
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default CaseBattlesGame
