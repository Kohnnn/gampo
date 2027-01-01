import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ArrowUpRight,
  Coins,
  Crown,
  Flame,
  Package,
  Repeat,
  RotateCw,
  Sparkles,
  Swords,
  Trash2,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react'
import confetti from 'canvas-confetti'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { CaseArt, PixiCaseReel, type CaseReelItem } from '../../engines/showcase'
import { resolveCaseImageUrl } from '../../engines/showcase/PixiCaseReel'
import { nextFloat, nextInt, nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, CaseDrop, GameSlug } from '../../core/types'

export type ManifestItem = {
  id: string
  name: string
  image?: string
  rarity?: string
  color?: string
  multiplier?: number
  valueGc?: number
  isRare?: boolean
}

export type ManifestCase = {
  id: string
  name: string
  image?: string
  description?: string | null
  tier?: string
  items?: ManifestItem[]
  openPriceGc?: number
}

export type CaseBattleSeat = {
  id: string
  name: string
  isHuman: boolean
  team?: 'A' | 'B'
  drops: CaseDrop[]
  totalValue: number
}

export type CaseBattleResolution = {
  winnerIds: string[]
  winningScore: number
  totalPot: number
  payoutPerWinner: number
  humanWon: boolean
  humanPayout: number
  crazyMode?: boolean
  winningTeam?: 'A' | 'B' | 'tie'
}

export type TradeUpResolution = {
  valid: boolean
  reason?: string
  targetTier: number
  targetRarity: RarityKey
  estimatedValue: number
}

export type RarityKey = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic'

const fallbackCases: ManifestCase[] = [
  {
    id: 'practice-spectrum',
    name: 'Spectrum Practice Case',
    tier: 'rare',
    openPriceGc: 10,
    items: [
      { id: 'spectrum-milspec', name: 'MP7 | Spectrum Scout', rarity: 'Mil-Spec Grade', color: '#4b69ff', multiplier: 1.4, valueGc: 4.5 },
      { id: 'spectrum-restricted', name: 'M4A1-S | Spectrum Phantom', rarity: 'Restricted', color: '#8847ff', multiplier: 3.4, valueGc: 14 },
      { id: 'spectrum-classified', name: 'AK-47 | Spectrum Nova', rarity: 'Classified', color: '#d32ce6', multiplier: 11, valueGc: 38 },
      { id: 'spectrum-covert', name: 'AWP | Spectrum Prism', rarity: 'Covert', color: '#eb4b4b', multiplier: 32, valueGc: 120 },
    ],
  },
  {
    id: 'practice-neon',
    name: 'Neon Circuit Case',
    tier: 'classified',
    openPriceGc: 20,
    items: [
      { id: 'neon-milspec', name: 'MP9 | Neon Trace', rarity: 'Mil-Spec Grade', color: '#4b69ff', multiplier: 1.5, valueGc: 8 },
      { id: 'neon-restricted', name: 'USP-S | Neon Pulse', rarity: 'Restricted', color: '#8847ff', multiplier: 4, valueGc: 26 },
      { id: 'neon-classified', name: 'AK-47 | Neon Overload', rarity: 'Classified', color: '#d32ce6', multiplier: 12, valueGc: 75 },
      { id: 'neon-covert', name: '★ Karambit | Neon Dragon', rarity: 'Covert', color: '#eb4b4b', multiplier: 48, valueGc: 260, isRare: true },
    ],
  },
]

const game: GameSlug = 'cases'
const BOT_NAMES = ['KestrelBot', 'ViperBot', 'ApexBot'] as const
const UPGRADE_TIERS = [1.5, 2, 5, 10] as const

const RARITY_ORDER: readonly RarityKey[] = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic']

const RARITY_STYLES: Record<RarityKey, { hex: string; border: string; bg: string; label: string }> = {
  common: { hex: '#94a3b8', border: 'border-slate-400/40', bg: 'bg-slate-500/15', label: 'Consumer' },
  uncommon: { hex: '#34d399', border: 'border-emerald-400/45', bg: 'bg-emerald-500/15', label: 'Industrial' },
  rare: { hex: '#4b69ff', border: 'border-blue-400/50', bg: 'bg-blue-500/15', label: 'Mil-Spec' },
  epic: { hex: '#8847ff', border: 'border-purple-400/55', bg: 'bg-purple-500/15', label: 'Restricted' },
  legendary: { hex: '#d32ce6', border: 'border-fuchsia-400/55', bg: 'bg-fuchsia-500/15', label: 'Classified' },
  mythic: { hex: '#eb4b4b', border: 'border-rose-400/65', bg: 'bg-rose-500/20', label: 'Covert' },
}

export function rarityName(value?: string): RarityKey {
  const text = String(value ?? 'common').toLowerCase()
  if (text.includes('covert') || text.includes('extraordinary') || text.includes('contraband') || text.includes('mythic')) return 'mythic'
  if (text.includes('classified') || text.includes('legendary')) return 'legendary'
  if (text.includes('restricted') || text.includes('epic')) return 'epic'
  if (text.includes('mil-spec') || text.includes('rare')) return 'rare'
  if (text.includes('industrial') || text.includes('uncommon')) return 'uncommon'
  return 'common'
}

export function rarityTier(value?: string): number {
  return RARITY_ORDER.indexOf(rarityName(value)) + 1
}

export function pickWeightedCaseItem(items: readonly ManifestItem[], scope: string): { item: ManifestItem; index: number } {
  if (!items.length) {
    return { item: fallbackCases[0].items![0], index: 0 }
  }
  const weights = items.map((entry) => {
    if (entry.isRare) return 0.45
    const r = rarityName(entry.rarity)
    if (r === 'mythic') return 1.8
    if (r === 'legendary') return 5.5
    if (r === 'epic') return 18
    if (r === 'rare') return 55
    return 70
  })
  const total = weights.reduce((sum, w) => sum + w, 0)
  let cursor = nextFloat(scope) * total
  for (let i = 0; i < items.length; i++) {
    cursor -= weights[i]
    if (cursor <= 0) return { item: items[i], index: i }
  }
  return { item: items[items.length - 1], index: items.length - 1 }
}

export function resolveCaseBattle(
  seats: ReadonlyArray<Pick<CaseBattleSeat, 'id' | 'name' | 'isHuman' | 'totalValue' | 'team'>>,
  options?: { crazyMode?: boolean; teamBattle?: boolean },
): CaseBattleResolution {
  if (!seats.length) {
    return { winnerIds: [], winningScore: 0, totalPot: 0, payoutPerWinner: 0, humanWon: false, humanPayout: 0 }
  }
  const crazy = Boolean(options?.crazyMode)
  const totalPot = round2(seats.reduce((sum, s) => sum + Math.max(0, s.totalValue), 0))

  // 2v2 Team Battle (Team A = seats 0,1 vs Team B = seats 2,3)
  if (options?.teamBattle && seats.length === 4) {
    const teamA = seats.slice(0, 2)
    const teamB = seats.slice(2, 4)
    const scoreA = round2(teamA.reduce((sum, s) => sum + s.totalValue, 0))
    const scoreB = round2(teamB.reduce((sum, s) => sum + s.totalValue, 0))
    const tie = Math.abs(scoreA - scoreB) < 0.005
    const teamAWins = !tie && (crazy ? scoreA < scoreB : scoreA > scoreB)
    const winners = tie ? seats : teamAWins ? teamA : teamB
    const winnerIds = winners.map((w) => w.id)
    const payoutPerWinner = winners.length ? round2(totalPot / winners.length) : 0
    const humanWon = winners.some((w) => w.isHuman)
    return {
      winnerIds,
      winningScore: tie ? scoreA : teamAWins ? scoreA : scoreB,
      totalPot,
      payoutPerWinner,
      humanWon,
      humanPayout: humanWon ? payoutPerWinner : 0,
      crazyMode: crazy,
      winningTeam: tie ? 'tie' : teamAWins ? 'A' : 'B',
    }
  }

  const winningScore = round2(
    crazy ? Math.min(...seats.map((s) => s.totalValue)) : Math.max(...seats.map((s) => s.totalValue)),
  )
  const winners = seats.filter((s) => Math.abs(s.totalValue - winningScore) < 0.005)
  const winnerIds = winners.map((s) => s.id)
  const payoutPerWinner = winners.length ? round2(totalPot / winners.length) : 0
  const humanWon = winners.some((w) => w.isHuman)
  return {
    winnerIds,
    winningScore,
    totalPot,
    payoutPerWinner,
    humanWon,
    humanPayout: humanWon ? payoutPerWinner : 0,
    crazyMode: crazy,
  }
}

export function evaluateTradeUpContract(items: readonly CaseDrop[]): TradeUpResolution {
  if (items.length !== 5) {
    return {
      valid: false,
      reason: 'Select exactly 5 items to forge a Trade-Up Contract.',
      targetTier: 1,
      targetRarity: 'common',
      estimatedValue: 0,
    }
  }
  const tiers = items.map((item) => Number(item.meta?.rarityTier ?? rarityTier(item.rarity)))
  const maxTier = Math.max(...tiers)
  if (maxTier >= 6) {
    return {
      valid: false,
      reason: 'Mythic / Covert items are already top tier and cannot be traded up.',
      targetTier: 6,
      targetRarity: 'mythic',
      estimatedValue: 0,
    }
  }
  const targetTier = Math.min(6, maxTier + 1)
  const targetRarity = RARITY_ORDER[targetTier - 1]
  const totalInput = items.reduce((sum, item) => sum + Math.max(1, Number(item.value ?? 1)), 0)
  const estimatedValue = round2(totalInput * 1.18)
  return { valid: true, targetTier, targetRarity, estimatedValue }
}

function itemPracticeValue(item: ManifestItem, unitStake: number): number {
  const baseMult = Number(item.multiplier ?? item.valueGc ?? 1)
  const raw = unitStake * Math.max(0.25, baseMult * 0.28)
  return round2(Math.max(0.5, raw))
}

function parseHexColor(color?: string, rarity?: RarityKey): number {
  const fallback = rarity ? RARITY_STYLES[rarity].hex : '#4b69ff'
  const clean = String(color ?? fallback).replace('#', '')
  const parsed = Number.parseInt(clean, 16)
  return Number.isFinite(parsed) ? parsed : 0x4b69ff
}

function readDockStake(fallback = 10): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-cases') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function SkinThumb({
  src,
  alt,
  rarity = 'common',
  size = 64,
}: {
  src?: string
  alt?: string
  rarity?: RarityKey
  size?: number
}) {
  const primary = resolveCaseImageUrl(src)
  const [stage, setStage] = useState<'primary' | 'direct' | 'fallback'>(primary ? 'primary' : 'fallback')
  const color = RARITY_STYLES[rarity].hex

  useEffect(() => {
    setStage(primary ? 'primary' : 'fallback')
  }, [primary])

  const activeSrc =
    stage === 'primary'
      ? primary
      : stage === 'direct' && src && /^https?:\/\//i.test(src)
        ? src
        : null

  if (!activeSrc || stage === 'fallback') {
    return <CaseArt src={src} alt={alt} rarity={rarity} size={size} loading="eager" />
  }

  return (
    <span
      className="relative inline-grid shrink-0 place-items-center overflow-hidden rounded-xl"
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        border: `1px solid ${color}66`,
        background: `radial-gradient(circle at 50% 30%, ${color}33, transparent 62%), linear-gradient(145deg, #13222e, #0a141d)`,
        boxShadow: `0 0 16px ${color}24`,
      }}
    >
      <img
        src={activeSrc}
        alt={alt ?? 'Weapon finish'}
        loading="eager"
        decoding="async"
        draggable={false}
        onError={() => {
          if (stage === 'primary' && src && primary !== src && /^https?:\/\//i.test(src)) {
            setStage('direct')
          } else {
            setStage('fallback')
          }
        }}
        className="h-full w-full object-contain p-1"
        style={{ filter: `drop-shadow(0 3px 8px rgba(0,0,0,0.55))` }}
      />
    </span>
  )
}

export function CasesGame() {
  const [manifest, setManifest] = useState<ManifestCase[]>(fallbackCases)
  const [selectedCase, setSelectedCase] = useState(fallbackCases[0].id)
  const [tab, setTab] = useState<'open' | 'battles' | 'upgrade' | 'inventory' | 'trade'>('open')

  const globalTurbo = useWalletStore((state) => state.turboMode)
  const inventory = useWalletStore((state) => state.caseInventory)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const addCaseDrop = useWalletStore((state) => state.addCaseDrop)
  const updateCaseInventory = useWalletStore((state) => state.updateCaseInventory)

  // Open Cases state
  const [quantity, setQuantity] = useState<1 | 3 | 5>(1)
  const [quickLocal, setQuickLocal] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [reveal, setReveal] = useState<Array<{ drop: CaseDrop; reelIndex: number }>>([])
  const [rollUpValue, setRollUpValue] = useState(0)
  const [revealSold, setRevealSold] = useState(false)
  const [spinNonce, setSpinNonce] = useState(0)

  // Case Battles state (1v1, 2v2 team, 4way + Rainbet Crazy Mode!)
  const [battleFormat, setBattleFormat] = useState<'1v1' | '2v2' | '4way'>('1v1')
  const [crazyMode, setCrazyMode] = useState(false)
  const [battleRounds, setBattleRounds] = useState<1 | 2 | 3 | 4 | 5>(3)
  const [battleActive, setBattleActive] = useState(false)
  const [battleRoundIndex, setBattleRoundIndex] = useState(0)
  const [battleSeats, setBattleSeats] = useState<CaseBattleSeat[]>([])
  const [battleCurrentReelIndices, setBattleCurrentReelIndices] = useState<number[]>([])
  const [battleResolution, setBattleResolution] = useState<CaseBattleResolution | null>(null)
  const [battleSpinKey, setBattleSpinKey] = useState(0)
  const [battleLastStake, setBattleLastStake] = useState(10)
  const [battleBigWin, setBattleBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  // Case Upgrade Wheel state (Rainbet Upgrader)
  const [upgradeMultiplier, setUpgradeMultiplier] = useState<1.5 | 2 | 5 | 10>(2)
  const [upgradeSourceItemId, setUpgradeSourceItemId] = useState<string | null>(null)
  const [upgradeRollUnder, setUpgradeRollUnder] = useState(true)
  const [upgradeSpinning, setUpgradeSpinning] = useState(false)
  const [upgradeAngle, setUpgradeAngle] = useState(0)
  const [upgradeResult, setUpgradeResult] = useState<{
    won: boolean
    rollPct: number
    targetItem: ManifestItem
    awardValue: number
    sourceLabel: string
  } | null>(null)

  // Inventory state
  const [filter, setFilter] = useState('all')
  const [sortBy, setSortBy] = useState<'value' | 'rarity' | 'recent'>('value')
  const [search, setSearch] = useState('')
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catalogPage, setCatalogPage] = useState(0)

  // Trade-Up Contract state
  const [tradeSelected, setTradeSelected] = useState<string[]>([])
  const [tradeForging, setTradeForging] = useState(false)
  const [tradeReveal, setTradeReveal] = useState<CaseDrop | null>(null)

  const [results, setResults] = useState<BetResult[]>([])
  const timersRef = useRef<number[]>([])

  const quick = quickLocal || globalTurbo

  useEffect(() => {
    let cancelled = false
    fetch('/data/cs-cases.json')
      .then((response) => (response.ok ? (response.json() as Promise<ManifestCase[]>) : []))
      .then((items) => {
        if (!cancelled && Array.isArray(items) && items.length) {
          const valid = items.filter((c) => (c.items?.length ?? 0) >= 3)
          const list = valid.length ? valid : items
          setManifest(list)
          const preferred = list.find((c) => (c.items?.length ?? 0) >= 10) ?? list[0]
          setSelectedCase(preferred.id)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      timersRef.current.forEach((id) => window.clearTimeout(id))
      timersRef.current = []
    }
  }, [])

  const scheduleTimer = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms)
    timersRef.current.push(id)
    return id
  }

  const activeCase = manifest.find((item) => item.id === selectedCase) ?? manifest[0]
  const caseItems = activeCase?.items?.length ? activeCase.items : fallbackCases[0].items ?? []

  // Target skin catalog for Upgrader
  const upgradeTargetCatalog = useMemo(() => {
    const all = manifest.flatMap((c) => c.items ?? [])
    const highTier = all.filter((i) => rarityTier(i.rarity) >= 4)
    return highTier.length ? highTier : caseItems
  }, [caseItems, manifest])

  const upgradeSourceItem = useMemo(
    () => inventory.find((d) => d.id === upgradeSourceItemId) ?? null,
    [inventory, upgradeSourceItemId],
  )

  const upgradeTargetSkin = useMemo(() => {
    const desiredTier = upgradeMultiplier >= 10 ? 6 : upgradeMultiplier >= 5 ? 5 : upgradeMultiplier >= 2 ? 4 : 3
    const match =
      upgradeTargetCatalog.find((i) => rarityTier(i.rarity) >= desiredTier) ??
      upgradeTargetCatalog[upgradeTargetCatalog.length - 1] ??
      caseItems[caseItems.length - 1]
    return match
  }, [caseItems, upgradeMultiplier, upgradeTargetCatalog])

  const upgradeWinChance = useMemo(() => Number((96 / upgradeMultiplier).toFixed(2)), [upgradeMultiplier])

  const reelItems = useMemo<CaseReelItem[]>(
    () =>
      caseItems.map((item) => {
        const r = rarityName(item.rarity)
        return {
          id: item.id,
          label: item.name,
          rarity: r,
          color: parseHexColor(item.color, r),
          image: item.image,
          valueGc: Number(item.valueGc ?? item.multiplier ?? 1),
        }
      }),
    [caseItems],
  )

  const makeDrop = (item: ManifestItem, index: number, sourceCase: ManifestCase, unitStake: number): CaseDrop => {
    const wear = nextRange(`cases:wear:${sourceCase.id}:${index}:${Date.now()}`, 0.01, 0.98)
    const label = item.name || 'Mystery Finish'
    const value = itemPracticeValue(item, unitStake)
    return {
      id: `drop-${Date.now()}-${index}-${nextInt('cases:id', 99999)}`,
      caseId: sourceCase.id,
      rarity: item.rarity ?? 'Mil-Spec Grade',
      label,
      value,
      opened: true,
      createdAt: Date.now(),
      meta: {
        image: item.image,
        wear: Number(wear.toFixed(4)),
        color: item.color,
        rarityTier: rarityTier(item.rarity),
      },
    }
  }

  useEffect(() => {
    if (spinning || reveal.length === 0) return
    const target = round2(reveal.reduce((sum, entry) => sum + Number(entry.drop.value ?? 0), 0))
    let frame = 0
    const steps = quick ? 4 : 18
    const timer = window.setInterval(() => {
      frame += 1
      const progress = Math.min(1, frame / steps)
      setRollUpValue(round2(target * (1 - Math.pow(1 - progress, 3))))
      if (progress >= 1) window.clearInterval(timer)
    }, 24)
    return () => window.clearInterval(timer)
  }, [spinning, reveal, quick])

  // Open Cases (1x, 3x, 5x simultaneous reels)
  const openCases = (stake: number) => {
    const totalStake = round2(stake * quantity)
    if (spinning || battleActive || upgradeSpinning || !activeCase || !placeStake(totalStake, game)) return

    const picks = Array.from({ length: quantity }, (_, index) => {
      const picked = pickWeightedCaseItem(caseItems, `cases:open:${activeCase.id}:${index}:${Date.now()}`)
      const drop = makeDrop(picked.item, index, activeCase, stake)
      return { drop, reelIndex: picked.index }
    })

    setReveal(picks)
    setRevealSold(false)
    setRollUpValue(0)
    setSpinNonce((n) => n + 1)
    setSpinning(true)
    playSound('caseOpen')

    const spinDuration = quick ? 420 : 2300
    scheduleTimer(() => {
      setSpinning(false)
      picks.forEach((p) => addCaseDrop(p.drop))
      const totalValue = round2(picks.reduce((sum, p) => sum + Number(p.drop.value ?? 0), 0))
      const hasKnife = picks.some((p) => /★|knife|karambit|butterfly|bayonet/i.test(p.drop.label ?? ''))
      const hasHighRarity = picks.some((p) => rarityTier(p.drop.rarity) >= 5)
      playSound(hasKnife ? 'caseKnife' : hasHighRarity || totalValue >= totalStake * 2 ? 'caseRare' : 'drop')
      if (hasHighRarity || totalValue >= totalStake * 1.5) {
        confetti({ particleCount: 95, spread: 75, origin: { y: 0.55 } })
      }
      const result: BetResult = {
        id: `cases-${Date.now()}`,
        game,
        stake: totalStake,
        payout: totalValue,
        net: round2(totalValue - totalStake),
        multiplier: totalStake ? round2(totalValue / totalStake) : 0,
        won: totalValue >= totalStake,
        createdAt: Date.now(),
        meta: { quantity, caseId: activeCase.id, drops: picks.map((p) => p.drop.label) },
      }
      setResults((items) => [result, ...items].slice(0, 10))
    }, spinDuration)
  }

  const quickSellReveal = () => {
    if (spinning || revealSold || reveal.length === 0) return
    const ids = new Set(reveal.map((r) => r.drop.id))
    const matching = inventory.filter((d) => ids.has(d.id))
    if (!matching.length) {
      setRevealSold(true)
      return
    }
    const credit = round2(matching.reduce((sum, d) => sum + Number(d.value ?? 0), 0))
    updateCaseInventory((items) => items.filter((item) => !ids.has(item.id)))
    if (credit > 0) creditReturn(credit, game, { action: 'quick-sell', count: matching.length })
    setRevealSold(true)
    playSound('cashout')
  }

  // Case Battles (1v1, 2v2 Team Battle, 4-Way + Crazy Mode!)
  const startCaseBattle = (stakePerRound: number) => {
    if (battleActive || spinning || upgradeSpinning || !activeCase) return
    const totalEntry = round2(stakePerRound * battleRounds)
    if (!placeStake(totalEntry, game)) return

    const isTeam = battleFormat === '2v2'
    const initialSeats: CaseBattleSeat[] =
      battleFormat === '1v1'
        ? [
            { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
            { id: 'bot-0', name: BOT_NAMES[0], isHuman: false, drops: [], totalValue: 0 },
          ]
        : isTeam
          ? [
              { id: 'human', name: 'You', isHuman: true, team: 'A', drops: [], totalValue: 0 },
              { id: 'ally-0', name: 'NovaAlly', isHuman: false, team: 'A', drops: [], totalValue: 0 },
              { id: 'bot-1', name: BOT_NAMES[1], isHuman: false, team: 'B', drops: [], totalValue: 0 },
              { id: 'bot-2', name: BOT_NAMES[2], isHuman: false, team: 'B', drops: [], totalValue: 0 },
            ]
          : [
              { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
              ...BOT_NAMES.map((botName, i) => ({
                id: `bot-${i}`,
                name: botName,
                isHuman: false,
                drops: [],
                totalValue: 0,
              })),
            ]

    const activeCrazy = crazyMode
    setBattleLastStake(stakePerRound)
    setBattleBigWin(null)
    setBattleResolution(null)
    setBattleSeats(initialSeats)
    setBattleRoundIndex(0)
    setBattleActive(true)

    const runRound = (roundIdx: number, runningSeats: CaseBattleSeat[]) => {
      const roundPicks = runningSeats.map((seat, seatIdx) => {
        const picked = pickWeightedCaseItem(
          caseItems,
          `cases:battle:${activeCase.id}:r${roundIdx}:s${seatIdx}:${Date.now()}`,
        )
        const drop = makeDrop(picked.item, roundIdx * 10 + seatIdx, activeCase, stakePerRound)
        return { drop, reelIndex: picked.index }
      })

      setBattleRoundIndex(roundIdx + 1)
      setBattleCurrentReelIndices(roundPicks.map((p) => p.reelIndex))
      setBattleSpinKey((k) => k + 1)
      playSound('caseOpen')

      const spinDuration = quick ? 480 : 1950
      scheduleTimer(() => {
        const updatedSeats = runningSeats.map((seat, seatIdx) => {
          const newDrop = roundPicks[seatIdx].drop
          return {
            ...seat,
            drops: [...seat.drops, newDrop],
            totalValue: round2(seat.totalValue + Number(newDrop.value ?? 0)),
          }
        })
        setBattleSeats(updatedSeats)
        const anyRare = roundPicks.some((p) => rarityTier(p.drop.rarity) >= 5)
        playSound(anyRare ? 'caseRare' : 'drop')

        if (roundIdx + 1 < battleRounds) {
          scheduleTimer(() => runRound(roundIdx + 1, updatedSeats), quick ? 260 : 580)
        } else {
          const resolution = resolveCaseBattle(updatedSeats, {
            crazyMode: activeCrazy,
            teamBattle: isTeam,
          })
          setBattleResolution(resolution)
          setBattleActive(false)
          const battleMult = totalEntry > 0 ? round2(resolution.humanPayout / totalEntry) : 0
          if (resolution.humanWon && resolution.humanPayout > 0) {
            creditReturn(resolution.humanPayout, game, {
              mode: 'battle',
              format: battleFormat,
              crazyMode: activeCrazy,
              rounds: battleRounds,
              pot: resolution.totalPot,
            })
            playSound('bigwin')
            if (resolution.humanPayout >= totalEntry) {
              setBattleBigWin({ amount: resolution.humanPayout, multiplier: battleMult })
            }
          } else {
            playSound('lose')
          }

          const battleResult: BetResult = {
            id: `battle-${Date.now()}`,
            game,
            stake: totalEntry,
            payout: resolution.humanPayout,
            net: round2(resolution.humanPayout - totalEntry),
            multiplier: battleMult,
            won: resolution.humanWon,
            createdAt: Date.now(),
            meta: {
              mode: 'battle',
              format: battleFormat,
              crazyMode: activeCrazy,
              rounds: battleRounds,
              pot: resolution.totalPot,
            },
          }
          setResults((prev) => [battleResult, ...prev].slice(0, 10))
        }
      }, spinDuration)
    }

    runRound(0, initialSeats)
  }

  // Case Upgrade Wheel (Rainbet Upgrader)
  const spinUpgradeWheel = (stakeFromDock?: number) => {
    if (upgradeSpinning || spinning || battleActive) return

    const usingItem = Boolean(upgradeSourceItem)
    const baseValue = usingItem
      ? round2(Number(upgradeSourceItem?.value ?? 1))
      : round2(stakeFromDock ?? readDockStake(10))

    if (baseValue <= 0) return

    if (usingItem && upgradeSourceItem) {
      updateCaseInventory((items) => items.filter((item) => item.id !== upgradeSourceItem.id))
      setUpgradeSourceItemId(null)
    } else {
      if (!placeStake(baseValue, game)) return
    }

    const receipt = nextRoll('cases:upgrade')
    const rollPct = Number((receipt.roll * 100).toFixed(2))
    const won = upgradeRollUnder ? rollPct <= upgradeWinChance : rollPct >= 100 - upgradeWinChance

    // Convert rollPct (0..100) into wheel degrees (0..360) plus 4 full rotations
    const targetDeg = (rollPct / 100) * 360
    const nextAngle = Math.ceil(upgradeAngle / 360) * 360 + (quick ? 720 : 1440) + targetDeg

    const targetItem = upgradeTargetSkin
    const awardValue = round2(baseValue * upgradeMultiplier)
    const sourceLabel = usingItem && upgradeSourceItem ? (upgradeSourceItem.label ?? 'Inventory Item') : `${formatCredits(baseValue)} Stake`

    setUpgradeResult(null)
    setUpgradeSpinning(true)
    setUpgradeAngle(nextAngle)
    playSound('spin')

    const spinMs = quick ? 480 : 2100
    scheduleTimer(() => {
      setUpgradeSpinning(false)
      setUpgradeResult({ won, rollPct, targetItem, awardValue, sourceLabel })

      if (won) {
        if (usingItem) {
          const upgradedDrop: CaseDrop = {
            id: `upgrade-${Date.now()}-${nextInt('cases:upgrade:id', 99999)}`,
            caseId: 'case-upgrader',
            rarity: targetItem.rarity ?? 'Covert',
            label: targetItem.name,
            value: awardValue,
            opened: true,
            createdAt: Date.now(),
            meta: {
              image: targetItem.image,
              wear: Number(nextRange('cases:upgrade:wear', 0.01, 0.22).toFixed(4)),
              color: targetItem.color ?? '#00e701',
              rarityTier: rarityTier(targetItem.rarity),
              upgraded: true,
            },
          }
          addCaseDrop(upgradedDrop)
        } else {
          creditReturn(awardValue, game, {
            mode: 'upgrader',
            multiplier: upgradeMultiplier,
            rollPct,
            targetItem: targetItem.name,
          })
        }
        playSound(upgradeMultiplier >= 5 ? 'bigwin' : 'win')
        confetti({ particleCount: upgradeMultiplier >= 5 ? 120 : 70, spread: 75, origin: { y: 0.55 } })
      } else {
        playSound('lose')
      }

      const result: BetResult = {
        id: `upgrade-${Date.now()}-${receipt.nonce}`,
        game,
        stake: baseValue,
        payout: won ? awardValue : 0,
        net: round2((won ? awardValue : 0) - baseValue),
        multiplier: won ? upgradeMultiplier : 0,
        won,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { mode: 'upgrader', targetMultiplier: upgradeMultiplier, rollPct, targetItem: targetItem.name },
      }
      setResults((prev) => [result, ...prev].slice(0, 10))
    }, spinMs)
  }

  const handleWorkspacePlay = (stake: number) => {
    if (tab === 'battles') {
      startCaseBattle(stake)
    } else if (tab === 'upgrade') {
      spinUpgradeWheel(stake)
    } else {
      if (tab !== 'open') setTab('open')
      openCases(stake)
    }
  }

  // Inventory helpers
  const visibleInventory = useMemo(() => {
    const filtered = inventory.filter((drop) => {
      const rarity = rarityName(String(drop.rarity))
      const matchesFilter =
        filter === 'all' ||
        rarity === filter ||
        (filter === 'favorite' && Boolean(drop.meta?.favorite)) ||
        (filter === 'archived' && Boolean(drop.meta?.archived))
      const matchesSearch =
        !search || `${drop.label ?? ''} ${drop.caseId} ${drop.rarity ?? ''}`.toLowerCase().includes(search.toLowerCase())
      return matchesFilter && matchesSearch
    })
    return [...filtered].sort((a, b) => {
      if (sortBy === 'value') return Number(b.value ?? 0) - Number(a.value ?? 0)
      if (sortBy === 'rarity') return rarityTier(b.rarity) - rarityTier(a.rarity) || Number(b.value ?? 0) - Number(a.value ?? 0)
      return b.createdAt - a.createdAt
    })
  }, [inventory, filter, search, sortBy])

  const sellSingle = (drop: CaseDrop) => {
    const val = round2(Number(drop.value ?? 0))
    updateCaseInventory((items) => items.filter((item) => item.id !== drop.id))
    setTradeSelected((prev) => prev.filter((id) => id !== drop.id))
    if (upgradeSourceItemId === drop.id) setUpgradeSourceItemId(null)
    if (val > 0) creditReturn(val, game, { action: 'sell-single', item: drop.label })
    playSound('cashout')
  }

  const sellAllVisible = () => {
    const sellable = visibleInventory.filter((drop) => !drop.meta?.favorite)
    if (!sellable.length) return
    const sellIds = new Set(sellable.map((d) => d.id))
    const totalCredit = round2(sellable.reduce((sum, d) => sum + Number(d.value ?? 0), 0))
    updateCaseInventory((items) => items.filter((item) => !sellIds.has(item.id)))
    setTradeSelected((prev) => prev.filter((id) => !sellIds.has(id)))
    if (upgradeSourceItemId && sellIds.has(upgradeSourceItemId)) setUpgradeSourceItemId(null)
    if (totalCredit > 0) creditReturn(totalCredit, game, { action: 'sell-all', count: sellable.length })
    playSound('cashout')
  }

  const toggleMeta = (drop: CaseDrop, key: 'favorite' | 'archived') => {
    updateCaseInventory((items) =>
      items.map((item) =>
        item.id === drop.id ? { ...item, meta: { ...item.meta, [key]: !Boolean(item.meta?.[key]) } } : item,
      ),
    )
    playSound('click')
  }

  const exportInventory = () => {
    const payload = JSON.stringify(visibleInventory, null, 2)
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'practice-case-inventory.json'
    anchor.click()
    URL.revokeObjectURL(url)
  }

  // Trade-Up Contract
  const tradeEligible = useMemo(
    () => inventory.filter((drop) => !drop.meta?.archived && rarityTier(drop.rarity) < 6),
    [inventory],
  )
  const selectedTradeDrops = useMemo(
    () => inventory.filter((drop) => tradeSelected.includes(drop.id)),
    [inventory, tradeSelected],
  )
  const tradeEvaluation = useMemo(() => evaluateTradeUpContract(selectedTradeDrops), [selectedTradeDrops])

  const toggleTrade = (id: string) => {
    if (tradeForging) return
    setTradeSelected((items) =>
      items.includes(id) ? items.filter((item) => item !== id) : items.length < 5 ? [...items, id] : items,
    )
    playSound('click')
  }

  const autoFillTrade = () => {
    if (tradeForging) return
    const candidates = [...tradeEligible].sort((a, b) => rarityTier(a.rarity) - rarityTier(b.rarity)).slice(0, 5)
    setTradeSelected(candidates.map((c) => c.id))
    playSound('click')
  }

  const forgeTradeUp = () => {
    if (tradeForging || !tradeEvaluation.valid) return
    setTradeForging(true)
    setTradeReveal(null)
    playSound('spin')

    const targetRarityKey = tradeEvaluation.targetRarity
    const targetTierNum = tradeEvaluation.targetTier
    const matchingPool = manifest
      .flatMap((c) => c.items ?? [])
      .filter((item) => rarityName(item.rarity) === targetRarityKey)

    scheduleTimer(() => {
      const pickedManifest = matchingPool.length
        ? matchingPool[nextInt(`cases:trade:item:${Date.now()}`, matchingPool.length)]
        : undefined
      const variance = nextRange(`cases:trade:var:${Date.now()}`, 0.92, 1.55)
      const forgedValue = round2(Math.max(2, tradeEvaluation.estimatedValue * variance))
      const forged: CaseDrop = {
        id: `trade-${Date.now()}-${nextInt('cases:trade:id', 9999)}`,
        caseId: 'trade-up-contract',
        rarity: pickedManifest?.rarity ?? RARITY_STYLES[targetRarityKey].label,
        label: pickedManifest?.name ?? `${selectedTradeDrops[0]?.label ?? 'Forged Finish'} · Upgraded`,
        value: forgedValue,
        opened: true,
        createdAt: Date.now(),
        meta: {
          image: pickedManifest?.image ?? selectedTradeDrops[0]?.meta?.image,
          wear: Number(nextRange('cases:trade:wear', 0.01, 0.28).toFixed(4)),
          color: pickedManifest?.color ?? RARITY_STYLES[targetRarityKey].hex,
          rarityTier: targetTierNum,
          forged: true,
        },
      }

      const consumedIds = new Set(tradeSelected)
      updateCaseInventory((items) => [...items.filter((item) => !consumedIds.has(item.id)), forged])
      setTradeSelected([])
      setTradeForging(false)
      setTradeReveal(forged)
      playSound('bigwin')
      confetti({ particleCount: 120, spread: 80, origin: { y: 0.5 } })
    }, quick ? 350 : 1000)
  }

  const totalInventoryValue = useMemo(
    () => round2(visibleInventory.reduce((sum, item) => sum + Number(item.value ?? 0), 0)),
    [visibleInventory],
  )
  const sellableVisibleValue = useMemo(
    () => round2(visibleInventory.filter((i) => !i.meta?.favorite).reduce((sum, item) => sum + Number(item.value ?? 0), 0)),
    [visibleInventory],
  )

  const leaderScore = useMemo(() => {
    if (!battleSeats.length) return 0
    return crazyMode
      ? Math.min(...battleSeats.map((s) => s.totalValue))
      : Math.max(...battleSeats.map((s) => s.totalValue))
  }, [battleSeats, crazyMode])

  const teamATotal = useMemo(
    () => round2(battleSeats.filter((s) => s.team === 'A').reduce((sum, s) => sum + s.totalValue, 0)),
    [battleSeats],
  )
  const teamBTotal = useMemo(
    () => round2(battleSeats.filter((s) => s.team === 'B').reduce((sum, s) => sum + s.totalValue, 0)),
    [battleSeats],
  )

  const expectedMultiplier =
    tab === 'upgrade'
      ? upgradeMultiplier
      : tab === 'battles'
        ? battleFormat === '4way'
          ? 4
          : 2
        : 1.5

  // SVG Upgrader Wheel Geometry
  const WHEEL_SIZE = 288
  const WHEEL_CENTER = WHEEL_SIZE / 2
  const WHEEL_RADIUS = 116
  const WHEEL_CIRC = 2 * Math.PI * WHEEL_RADIUS
  const winArcLength = (upgradeWinChance / 100) * WHEEL_CIRC

  const dockChildren = (
    <div className="space-y-3">
      {tab !== 'upgrade' && (
        <div>
          <label htmlFor="case-select-dock" className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">
            Crate Selection
          </label>
          <select
            id="case-select-dock"
            disabled={spinning || battleActive}
            value={selectedCase}
            onChange={(event) => setSelectedCase(event.target.value)}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-2 text-xs font-semibold text-[var(--text-primary)] outline-none focus:border-[var(--accent-secondary)] disabled:opacity-50"
          >
            {manifest.slice(0, 32).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {tab === 'battles' ? (
        <>
          <div>
            <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">Battle Format</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: '1v1', label: '1v1' },
                  { id: '2v2', label: '2v2 Team' },
                  { id: '4way', label: '4-Way' },
                ] as const
              ).map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  disabled={battleActive}
                  onClick={() => setBattleFormat(fmt.id)}
                  className={`rounded-lg border py-2 text-xs font-bold transition ${
                    battleFormat === fmt.id
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-40`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Rainbet Crazy Mode Toggle */}
          <button
            type="button"
            disabled={battleActive}
            onClick={() => {
              playSound('click')
              setCrazyMode((c) => !c)
            }}
            className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-extrabold transition ${
              crazyMode
                ? 'border-fuchsia-400/70 bg-fuchsia-500/15 text-fuchsia-300 shadow-[0_0_16px_rgba(217,70,239,0.22)]'
                : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            } disabled:opacity-40`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5" />
              Crazy Mode (Lowest Wins)
            </span>
            <span className="rounded px-1.5 py-0.5 text-[10px] uppercase">
              {crazyMode ? 'ON' : 'OFF'}
            </span>
          </button>

          <div>
            <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">
              Battle Rounds ({battleRounds})
            </span>
            <div className="grid grid-cols-5 gap-1">
              {([1, 2, 3, 4, 5] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={battleActive}
                  onClick={() => setBattleRounds(r)}
                  className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                    battleRounds === r
                      ? 'border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/20 text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-40`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : tab === 'upgrade' ? (
        <div className="space-y-2.5">
          <div>
            <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">
              Target Upgrade Multiplier
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {UPGRADE_TIERS.map((tier) => (
                <button
                  key={tier}
                  type="button"
                  disabled={upgradeSpinning}
                  onClick={() => {
                    playSound('click')
                    setUpgradeMultiplier(tier)
                  }}
                  className={`rounded-lg border py-2 text-xs font-extrabold tabular-nums transition ${
                    upgradeMultiplier === tier
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-40`}
                >
                  {tier}×
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
            Win Chance: <strong className="text-[var(--accent-primary)] tabular-nums">{upgradeWinChance}%</strong> ·
            {upgradeSourceItem
              ? ` Upgrading "${upgradeSourceItem.label}"`
              : ' Using Practice Stake directly'}
          </div>
        </div>
      ) : (
        <div>
          <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">Simultaneous Reels</span>
          <div className="grid grid-cols-3 gap-1.5">
            {([1, 3, 5] as const).map((value) => (
              <button
                type="button"
                key={value}
                disabled={spinning}
                onClick={() => setQuantity(value)}
                className={`rounded-lg border py-2 text-xs font-bold transition ${
                  quantity === value
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                } disabled:opacity-40`}
              >
                {value}×
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-secondary)]">
        <span>Fast Spin {globalTurbo ? '(Turbo On)' : ''}</span>
        <input
          type="checkbox"
          checked={quick}
          onChange={(event) => setQuickLocal(event.target.checked)}
          className="h-4 w-4 accent-[var(--accent-primary)]"
        />
      </label>
    </div>
  )

  return (
    <GameWorkspace
      game={game}
      onPlay={handleWorkspacePlay}
      results={results}
      activeRound={spinning || battleActive || upgradeSpinning}
      supportsAuto={false}
      expectedMultiplier={expectedMultiplier}
      betDockChildren={dockChildren}
    >
      <div className="space-y-4">
        {/* 5 Flagship Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-3">
          {(
            [
              { id: 'open', label: 'Open Cases', icon: Package },
              { id: 'battles', label: 'Case Battles', icon: Swords },
              { id: 'upgrade', label: 'Case Upgrade', icon: TrendingUp },
              { id: 'inventory', label: `Inventory (${inventory.length})`, icon: Coins },
              { id: 'trade', label: 'Trade-Up Contract', icon: Repeat },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              onClick={() => {
                playSound('click')
                setTab(id)
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold tracking-wide transition ${
                tab === id
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_6px_18px_rgba(0,231,1,0.28)]'
                  : 'border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* TAB 1: OPEN CASES */}
        {tab === 'open' && (
          <div className="space-y-4">
            <div className="grid gap-4 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/90 p-4 md:grid-cols-[150px_1fr]">
              <SkinThumb src={activeCase?.image} alt={activeCase?.name} rarity={rarityName(activeCase?.tier)} size={142} />
              <div className="flex flex-col justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                      Cases 2.0
                    </span>
                    <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                      {caseItems.length} finishes
                    </span>
                    <span className="rounded-md bg-[var(--accent-secondary)]/20 px-2 py-0.5 text-[10px] font-bold text-[#7cc4ff]">
                      {quantity}× Reels Active
                    </span>
                  </div>
                  <h2 className="mt-2 text-2xl font-black text-[var(--text-primary)]">{activeCase?.name}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {activeCase?.description ?? 'Simultaneous rarity-weighted reel pulls with live practice value roll-ups.'}
                  </p>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
                  <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-1.5 font-semibold text-[var(--accent-gold)]">
                    Guide Price: {Number(activeCase?.openPriceGc ?? 10).toFixed(2)} GC
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(['rare', 'epic', 'legendary', 'mythic'] as RarityKey[]).map((rk) => (
                      <span
                        key={rk}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-1 text-[10px] font-bold text-[var(--text-secondary)]"
                      >
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: RARITY_STYLES[rk].hex }} />
                        {RARITY_STYLES[rk].label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3">
              {Array.from({ length: quantity }, (_, slotIndex) => {
                const slotPick = reveal[slotIndex]
                return (
                  <div
                    key={`open-slot-${slotIndex}-${activeCase?.id}-${spinNonce}`}
                    className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1.5"
                  >
                    {quantity > 1 && (
                      <span className="pointer-events-none absolute left-3 top-2.5 z-10 rounded-md bg-[var(--bg-canvas)]/90 px-2 py-0.5 text-[10px] font-extrabold text-[var(--text-secondary)]">
                        Reel #{slotIndex + 1}
                      </span>
                    )}
                    <PixiCaseReel
                      items={reelItems}
                      spinning={spinning}
                      selectedIndex={slotPick?.reelIndex}
                      durationMs={quick ? 380 : 2100 + slotIndex * 110}
                      compact={quantity >= 3}
                    />
                  </div>
                )
              })}
            </div>

            <AnimatePresence>
              {!spinning && reveal.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 12, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0 }}
                  className="space-y-3 rounded-2xl border border-[var(--accent-primary)]/40 bg-[radial-gradient(circle_at_top,rgba(0,231,1,0.14),transparent_60%),var(--bg-panel)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Sparkles className="h-5 w-5 text-[var(--accent-primary)]" />
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                          Unboxed Practice Value ({reveal.length} {reveal.length === 1 ? 'item' : 'items'})
                        </p>
                        <p className="text-2xl font-black text-[var(--accent-primary)] tabular-nums">
                          {formatCredits(rollUpValue)}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={revealSold}
                        onClick={quickSellReveal}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-extrabold text-[var(--accent-primary-ink)] transition hover:brightness-110 disabled:opacity-40"
                      >
                        <Coins className="h-3.5 w-3.5" />
                        {revealSold ? 'Sold to Practice Wallet' : `Quick Sell (+${formatCredits(rollUpValue)})`}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (reveal[0]?.drop.id) setUpgradeSourceItemId(reveal[0].drop.id)
                          setTab('upgrade')
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-[var(--accent-secondary)]/50 bg-[var(--accent-secondary)]/15 px-3.5 py-2 text-xs font-bold text-[#7cc4ff] transition hover:bg-[var(--accent-secondary)]/25"
                      >
                        <TrendingUp className="h-3.5 w-3.5" />
                        Upgrade Drop
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('inventory')}
                        className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
                      >
                        Inventory
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {reveal.map(({ drop }) => {
                      const rk = rarityName(drop.rarity)
                      const style = RARITY_STYLES[rk]
                      return (
                        <motion.div
                          key={drop.id}
                          initial={{ opacity: 0, scale: 0.92 }}
                          animate={{ opacity: 1, scale: 1 }}
                          className={`flex items-center gap-3 rounded-xl border ${style.border} ${style.bg} p-3`}
                        >
                          <SkinThumb src={String(drop.meta?.image ?? '')} alt={drop.label} rarity={rk} size={62} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-white">{drop.label}</p>
                            <p className="text-[11px] font-bold uppercase" style={{ color: style.hex }}>
                              {drop.rarity}
                            </p>
                            <div className="mt-1 flex items-center justify-between text-xs">
                              <span className="font-extrabold text-[var(--accent-primary)] tabular-nums">
                                {formatCredits(Number(drop.value ?? 0))}
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                                Wear {Number(drop.meta?.wear ?? 0).toFixed(4)}
                              </span>
                            </div>
                          </div>
                        </motion.div>
                      )
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Case Contents Grid */}
            <div className="space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/85 p-3.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                  Case Contents ({caseItems.length} Finishes)
                </p>
                <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                  Sorted by Rarity &amp; Value
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {[...caseItems]
                  .sort((a, b) => rarityTier(b.rarity) - rarityTier(a.rarity) || Number(b.valueGc ?? 0) - Number(a.valueGc ?? 0))
                  .map((item) => {
                    const rk = rarityName(item.rarity)
                    const style = RARITY_STYLES[rk]
                    return (
                      <div
                        key={item.id}
                        className="relative flex flex-col items-center justify-between overflow-hidden rounded-xl border p-2.5 text-center transition hover:brightness-110"
                        style={{
                          borderColor: `${style.hex}44`,
                          background: `radial-gradient(ellipse at 50% 20%, ${style.hex}24, transparent 65%), #11212d`,
                        }}
                      >
                        <SkinThumb src={item.image} alt={item.name} rarity={rk} size={68} />
                        <div className="mt-2 w-full">
                          <p className="truncate text-[11px] font-bold text-white" title={item.name}>
                            {item.name}
                          </p>
                          <p className="text-[9px] font-bold uppercase tracking-wider" style={{ color: style.hex }}>
                            {style.label}
                          </p>
                          <p className="mt-0.5 text-[11px] font-extrabold tabular-nums text-[var(--accent-primary)]">
                            {Number(item.valueGc ?? item.multiplier ?? 1).toFixed(2)} GC
                          </p>
                        </div>
                        <span
                          className="absolute inset-x-0 bottom-0 h-[3px]"
                          style={{ backgroundColor: style.hex, boxShadow: `0 0 8px ${style.hex}` }}
                        />
                      </div>
                    )
                  })}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: RAINBET SYNCHRONIZED MULTI-LANE CASE BATTLES (1v1, 2v2 Team, 4-Way + Crazy Mode) */}
        {tab === 'battles' && (
          <div className="space-y-4">
            {/* Arena Header + Synchronized Round Progress Bar */}
            <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/95 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <SkinThumb src={activeCase?.image} alt={activeCase?.name} rarity={rarityName(activeCase?.tier)} size={68} />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-secondary)]/20 px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#7cc4ff]">
                        {battleFormat === '2v2' ? <Users className="h-3 w-3" /> : <Swords className="h-3 w-3" />}
                        {battleFormat === '1v1' ? '1v1 Duel' : battleFormat === '2v2' ? '2v2 Team Battle' : '4-Way Pot'}
                      </span>
                      {crazyMode && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#a855f7]/60 bg-[#a855f7]/20 px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#d8b4fe]">
                          <Zap className="h-3 w-3" /> Crazy Mode · Lowest Wins
                        </span>
                      )}
                      <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent-gold)]">
                        {battleActive
                          ? `Round ${battleRoundIndex} / ${battleRounds}`
                          : `${battleRounds} Round${battleRounds > 1 ? 's' : ''} Synchronized`}
                      </span>
                    </div>
                    <h2 className="mt-1 text-xl font-black text-[var(--text-primary)]">{activeCase?.name} Arena</h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {battleFormat === '2v2'
                        ? `Team Alpha (You + NovaAlly) vs Team Bravo. ${crazyMode ? 'Lowest combined team score sweeps & splits the pot!' : 'Highest combined team score sweeps & splits the pot!'}`
                        : `All seats spin simultaneously. ${crazyMode ? 'Crazy Mode active: LOWEST cumulative value sweeps the entire pot!' : 'Highest cumulative value sweeps the entire pot.'}`}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-4 py-2.5 text-right">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Live Battle Pot</p>
                  <p className="text-xl font-black text-[var(--accent-primary)] tabular-nums">
                    {formatCredits(round2(battleSeats.reduce((sum, s) => sum + s.totalValue, 0)))}
                  </p>
                </div>
              </div>

              {/* Synchronized Round Stepper */}
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)]/70 pt-2.5">
                <span className="mr-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--text-muted)]">
                  Rounds
                </span>
                {Array.from({ length: battleRounds }, (_, idx) => {
                  const roundNum = idx + 1
                  const completed = battleSeats.length > 0 && (battleSeats[0]?.drops.length ?? 0) >= roundNum
                  const active = battleActive && battleRoundIndex === roundNum
                  return (
                    <span
                      key={roundNum}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-extrabold tabular-nums transition ${
                        active
                          ? crazyMode
                            ? 'border-[#a855f7] bg-[#a855f7]/25 text-[#e9d5ff] shadow-[0_0_12px_rgba(168,85,247,0.4)]'
                            : 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)] shadow-[0_0_12px_rgba(255,206,0,0.3)]'
                          : completed
                            ? 'border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                      }`}
                    >
                      R{roundNum}
                    </span>
                  )
                })}
              </div>
            </div>

            {/* 2v2 Team Scoreboard */}
            {battleFormat === '2v2' && battleSeats.length === 4 && (
              <div className="grid grid-cols-2 gap-3">
                {(() => {
                  const hasScore = battleSeats.some((s) => s.drops.length > 0)
                  const teamALeading = hasScore && (crazyMode ? teamATotal < teamBTotal : teamATotal > teamBTotal)
                  const teamBLeading = hasScore && (crazyMode ? teamBTotal < teamATotal : teamBTotal > teamATotal)
                  return (
                    <>
                      <div
                        className={`flex items-center justify-between rounded-xl border px-4 py-2.5 transition ${
                          teamALeading
                            ? crazyMode
                              ? 'border-[#a855f7] bg-[#a855f7]/15 shadow-[0_0_18px_rgba(168,85,247,0.22)]'
                              : 'border-[#ffce00]/70 bg-[var(--accent-primary)]/12 shadow-[0_0_18px_rgba(0,231,1,0.16)]'
                            : 'border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/8'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                          {teamALeading && (
                            crazyMode
                              ? <Zap className="h-3.5 w-3.5 text-[#c084fc]" />
                              : <Crown className="h-3.5 w-3.5 text-[#ffce00]" />
                          )}
                          Team Alpha (You + NovaAlly)
                        </span>
                        <span className="text-base font-black text-white tabular-nums">{formatCredits(teamATotal)}</span>
                      </div>
                      <div
                        className={`flex items-center justify-between rounded-xl border px-4 py-2.5 transition ${
                          teamBLeading
                            ? crazyMode
                              ? 'border-[#a855f7] bg-[#a855f7]/15 shadow-[0_0_18px_rgba(168,85,247,0.22)]'
                              : 'border-[#ffce00]/70 bg-rose-500/15 shadow-[0_0_18px_rgba(244,63,94,0.16)]'
                            : 'border-rose-400/35 bg-rose-500/8'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-rose-300">
                          {teamBLeading && (
                            crazyMode
                              ? <Zap className="h-3.5 w-3.5 text-[#c084fc]" />
                              : <Crown className="h-3.5 w-3.5 text-[#ffce00]" />
                          )}
                          Team Bravo (ViperBot + ApexBot)
                        </span>
                        <span className="text-base font-black text-white tabular-nums">{formatCredits(teamBTotal)}</span>
                      </div>
                    </>
                  )
                })()}
              </div>
            )}

            {/* Dramatic End-of-Battle Pot Sweep Banner */}
            <AnimatePresence>
              {battleResolution && !battleActive && (
                <motion.div
                  initial={{ opacity: 0, y: -10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className={`relative overflow-hidden rounded-2xl border p-4 ${
                    battleResolution.humanWon
                      ? battleResolution.crazyMode
                        ? 'border-[#a855f7] bg-[radial-gradient(circle_at_left,rgba(168,85,247,0.28),transparent_60%),var(--bg-panel)] shadow-[0_0_32px_rgba(168,85,247,0.28)]'
                        : 'border-[#00e701]/70 bg-[radial-gradient(circle_at_left,rgba(0,231,1,0.22),transparent_60%),var(--bg-panel)] shadow-[0_0_32px_rgba(0,231,1,0.22)]'
                      : 'border-[var(--accent-danger)]/55 bg-[radial-gradient(circle_at_left,rgba(237,65,99,0.2),transparent_60%),var(--bg-panel)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <motion.div
                        animate={{ rotate: battleResolution.humanWon ? [0, -8, 8, 0] : 0, scale: [1, 1.08, 1] }}
                        transition={{ duration: 0.9, repeat: battleResolution.humanWon ? 2 : 0 }}
                        className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border ${
                          battleResolution.humanWon
                            ? battleResolution.crazyMode
                              ? 'border-[#a855f7]/60 bg-[#a855f7]/20 text-[#d8b4fe]'
                              : 'border-[#ffce00]/60 bg-[#ffce00]/15 text-[#ffce00]'
                            : 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 text-[var(--accent-danger)]'
                        }`}
                      >
                        {battleResolution.crazyMode ? <Zap className="h-6 w-6" /> : <Crown className="h-6 w-6" />}
                      </motion.div>
                      <div>
                        <p
                          className={`text-[10px] font-black uppercase tracking-[0.22em] ${
                            battleResolution.humanWon
                              ? battleResolution.crazyMode
                                ? 'text-[#d8b4fe]'
                                : 'text-[#00e701]'
                              : 'text-[#ed4163]'
                          }`}
                        >
                          {battleResolution.humanWon
                            ? battleResolution.crazyMode
                              ? 'Crazy Mode Pot Swept'
                              : 'Battle Pot Swept'
                            : 'Rival Pot Sweep'}
                        </p>
                        <p className="mt-0.5 text-base font-black text-white sm:text-lg">
                          {battleResolution.humanWon
                            ? `You swept +${formatCredits(battleResolution.humanPayout)} from the ${formatCredits(battleResolution.totalPot)} pot!`
                            : `${battleSeats
                                .filter((s) => battleResolution.winnerIds.includes(s.id))
                                .map((s) => s.name)
                                .join(' & ')} swept the ${formatCredits(battleResolution.totalPot)} pot.`}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)]">
                          {battleResolution.crazyMode ? 'Lowest' : 'Winning'} score:{' '}
                          <strong className="text-white tabular-nums">{formatCredits(battleResolution.winningScore)}</strong>{' '}
                          across {battleRounds} synchronized round{battleRounds > 1 ? 's' : ''}.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-black text-[var(--accent-primary)] tabular-nums">
                        Pot: {formatCredits(battleResolution.totalPot)}
                      </span>
                      <button
                        type="button"
                        onClick={() => startCaseBattle(battleLastStake)}
                        className="stake-cta-primary rounded-xl px-3.5 py-2 text-xs font-extrabold"
                      >
                        Rematch
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Synchronized Multi-Lane Arena: grid-cols-2 for 1v1, grid-cols-2 xl:grid-cols-4 for 2v2 / 4-Way */}
            <div
              className={`grid gap-3 ${
                battleFormat === '1v1' ? 'grid-cols-2' : 'grid-cols-2 xl:grid-cols-4'
              }`}
            >
              {(battleSeats.length
                ? battleSeats
                : battleFormat === '1v1'
                  ? [
                      { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
                      { id: 'bot-0', name: BOT_NAMES[0], isHuman: false, drops: [], totalValue: 0 },
                    ]
                  : battleFormat === '2v2'
                    ? [
                        { id: 'human', name: 'You', isHuman: true, team: 'A' as const, drops: [], totalValue: 0 },
                        { id: 'ally-0', name: 'NovaAlly', isHuman: false, team: 'A' as const, drops: [], totalValue: 0 },
                        { id: 'bot-1', name: BOT_NAMES[1], isHuman: false, team: 'B' as const, drops: [], totalValue: 0 },
                        { id: 'bot-2', name: BOT_NAMES[2], isHuman: false, team: 'B' as const, drops: [], totalValue: 0 },
                      ]
                    : [
                        { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
                        ...BOT_NAMES.map((name, i) => ({
                          id: `bot-${i}`,
                          name,
                          isHuman: false,
                          drops: [],
                          totalValue: 0,
                        })),
                      ]
              ).map((seat, seatIdx) => {
                const isWinner = Boolean(battleResolution?.winnerIds.includes(seat.id))
                const hasScored = battleSeats.length > 0 && seat.drops.length > 0
                const isTeamLeader =
                  battleFormat === '2v2' &&
                  hasScored &&
                  ((seat.team === 'A' && (crazyMode ? teamATotal <= teamBTotal : teamATotal >= teamBTotal)) ||
                    (seat.team === 'B' && (crazyMode ? teamBTotal <= teamATotal : teamBTotal >= teamATotal)))
                const isIndividualLeader =
                  battleFormat !== '2v2' && hasScored && Math.abs(seat.totalValue - leaderScore) < 0.005
                const isLeader = isWinner || isTeamLeader || isIndividualLeader

                return (
                  <div
                    key={seat.id}
                    className={`relative flex flex-col gap-2.5 rounded-2xl border p-2.5 transition-all sm:p-3 ${
                      isWinner
                        ? crazyMode
                          ? 'border-[#a855f7] bg-[#a855f7]/12 shadow-[0_0_26px_rgba(168,85,247,0.3)]'
                          : 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10 shadow-[0_0_26px_rgba(0,231,1,0.22)]'
                        : isLeader
                          ? crazyMode
                            ? 'border-[#a855f7]/75 bg-[var(--bg-panel)] shadow-[0_0_18px_rgba(168,85,247,0.2)]'
                            : 'border-[#ffce00]/70 bg-[var(--bg-panel)] shadow-[0_0_18px_rgba(255,206,0,0.16)]'
                          : 'border-[var(--border)] bg-[var(--bg-panel)]/90'
                    }`}
                  >
                    {/* Animated Leader Crown / Crazy Mode Lowest-Wins Crown */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="relative shrink-0">
                          <span
                            className={`grid h-7 w-7 place-items-center rounded-full text-xs font-black ${
                              seat.isHuman
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                                : seat.team === 'A'
                                  ? 'bg-[var(--accent-secondary)] text-white'
                                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {seat.name[0]}
                          </span>
                          {isLeader && (
                            <motion.span
                              initial={{ scale: 0.7, y: -4 }}
                              animate={{ scale: [1, 1.14, 1], y: [0, -2.5, 0] }}
                              transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                              title={crazyMode ? 'Crazy Mode Leader (Lowest Wins)' : 'Battle Leader'}
                              className={`absolute -right-1.5 -top-2 grid h-4.5 w-4.5 place-items-center rounded-full border shadow-md ${
                                crazyMode
                                  ? 'border-[#d8b4fe] bg-[#6b21a8] text-[#e9d5ff] shadow-[0_0_10px_rgba(168,85,247,0.75)]'
                                  : 'border-[#fff3b0] bg-[#1a2c38] text-[#ffce00] shadow-[0_0_10px_rgba(255,206,0,0.7)]'
                              }`}
                            >
                              {crazyMode ? <Zap className="h-2.5 w-2.5 fill-current" /> : <Crown className="h-2.5 w-2.5 fill-current" />}
                            </motion.span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-1 truncate text-xs font-extrabold text-[var(--text-primary)] sm:text-sm">
                            <span className="truncate">{seat.name}</span>
                            {seat.team && (
                              <span
                                className={`rounded px-1 py-0.5 text-[9px] font-black uppercase ${
                                  seat.team === 'A'
                                    ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                                    : 'bg-rose-500/15 text-rose-300'
                                }`}
                              >
                                {seat.team}
                              </span>
                            )}
                          </p>
                          <div className="flex items-center gap-1">
                            {isLeader ? (
                              <span
                                className={`inline-flex items-center gap-0.5 text-[9px] font-black uppercase tracking-wider ${
                                  crazyMode ? 'text-[#c084fc]' : 'text-[#ffce00]'
                                }`}
                              >
                                {crazyMode ? (
                                  <>
                                    <Zap className="h-2.5 w-2.5" />
                                    {isWinner ? 'Lowest Won' : 'Lowest Leads'}
                                  </>
                                ) : (
                                  <>
                                    <Crown className="h-2.5 w-2.5" />
                                    {isWinner ? 'Winner' : 'Leader'}
                                  </>
                                )}
                              </span>
                            ) : (
                              <span className="text-[10px] text-[var(--text-muted)]">
                                {seat.isHuman ? 'Player' : seat.team === 'A' ? 'Ally' : 'Rival'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <motion.div
                        key={`${seat.id}-${seat.totalValue}`}
                        initial={hasScored ? { scale: 1.12 } : false}
                        animate={{ scale: 1 }}
                        className="shrink-0 text-right"
                      >
                        <p className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">Cumulative</p>
                        <p
                          className={`text-sm font-black tabular-nums sm:text-base ${
                            isLeader && crazyMode ? 'text-[#d8b4fe]' : 'text-[var(--accent-primary)]'
                          }`}
                        >
                          {formatCredits(seat.totalValue)}
                        </p>
                      </motion.div>
                    </div>

                    {/* Active Synchronized Reel per Seat */}
                    <PixiCaseReel
                      key={`battle-reel-${seat.id}-${battleSpinKey}`}
                      items={reelItems}
                      spinning={battleActive}
                      selectedIndex={battleCurrentReelIndices[seatIdx]}
                      durationMs={quick ? 440 : 1850}
                      compact
                      height={battleFormat === '1v1' ? 132 : 118}
                      accentHex={crazyMode && isLeader ? '#a855f7' : undefined}
                      seatLabel={seat.name}
                    />

                    {/* Per-Seat Cumulative Round Pulls */}
                    {seat.drops.length > 0 && (
                      <div
                        className={`grid gap-1.5 ${
                          battleFormat === '1v1' ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1'
                        }`}
                      >
                        {seat.drops.map((d, rIdx) => {
                          const rk = rarityName(d.rarity)
                          return (
                            <div
                              key={d.id}
                              className={`flex items-center gap-2 rounded-lg border ${RARITY_STYLES[rk].border} ${RARITY_STYLES[rk].bg} px-2 py-1.5`}
                            >
                              <SkinThumb src={String(d.meta?.image ?? '')} alt={d.label} rarity={rk} size={28} />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[10px] font-bold text-white">
                                  R{rIdx + 1}: {d.label}
                                </p>
                                <p className="text-[10px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                                  {formatCredits(Number(d.value ?? 0))}
                                </p>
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
          </div>
        )}

        {/* TAB 3: CASE UPGRADE WHEEL (NEW Rainbet Upgrader!) */}
        {tab === 'upgrade' && (
          <div className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-[1fr_320px_1fr] lg:items-center">
              {/* Left Card: Source Stake or Inventory Item */}
              <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                    Your Input
                  </span>
                  {upgradeSourceItem && (
                    <button
                      type="button"
                      disabled={upgradeSpinning}
                      onClick={() => setUpgradeSourceItemId(null)}
                      className="text-[10px] font-bold text-[var(--accent-secondary)] hover:underline"
                    >
                      Use Stake Instead
                    </button>
                  )}
                </div>

                {upgradeSourceItem ? (
                  <div className="flex items-center gap-3 rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--bg-canvas)] p-3">
                    <SkinThumb
                      src={String(upgradeSourceItem.meta?.image ?? '')}
                      alt={upgradeSourceItem.label}
                      rarity={rarityName(upgradeSourceItem.rarity)}
                      size={66}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-extrabold text-white">{upgradeSourceItem.label}</p>
                      <p className="text-[11px] font-bold text-[var(--accent-primary)] tabular-nums">
                        {formatCredits(Number(upgradeSourceItem.value ?? 0))}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/70 p-5 text-center">
                    <Coins className="h-7 w-7 text-[var(--accent-gold)]" />
                    <p className="mt-2 text-xs font-extrabold text-white">Practice Stake Mode</p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      Uses BetDock stake directly, or select an item from Inventory below.
                    </p>
                  </div>
                )}

                {inventory.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Or Pick Inventory Skin
                    </p>
                    <div className="grid max-h-36 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
                      {inventory.slice(0, 8).map((drop) => (
                        <button
                          key={drop.id}
                          type="button"
                          disabled={upgradeSpinning}
                          onClick={() => {
                            playSound('click')
                            setUpgradeSourceItemId(drop.id === upgradeSourceItemId ? null : drop.id)
                          }}
                          className={`flex items-center gap-2 rounded-lg border p-1.5 text-left transition ${
                            upgradeSourceItemId === drop.id
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15'
                              : 'border-[var(--border)] bg-[var(--bg-canvas)] hover:border-[var(--text-muted)]'
                          }`}
                        >
                          <SkinThumb src={String(drop.meta?.image ?? '')} alt={drop.label} rarity={rarityName(drop.rarity)} size={32} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[10px] font-bold text-white">{drop.label}</p>
                            <p className="text-[10px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                              {formatCredits(Number(drop.value ?? 0))}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Center: Sleek Circular Probability Upgrade Wheel with Glowing Green Arc & Animated Needle */}
              <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_center,rgba(0,231,1,0.1),transparent_62%),var(--bg-panel)] p-4">
                <div className="relative flex h-[288px] w-[288px] items-center justify-center">
                  <svg viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`} className="h-full w-full overflow-visible">
                    {/* Outer dark metallic ring */}
                    <circle
                      cx={WHEEL_CENTER}
                      cy={WHEEL_CENTER}
                      r={132}
                      fill="var(--bg-canvas)"
                      stroke="var(--border)"
                      strokeWidth={3}
                    />
                    {/* Base loss track */}
                    <circle
                      cx={WHEEL_CENTER}
                      cy={WHEEL_CENTER}
                      r={WHEEL_RADIUS}
                      fill="none"
                      stroke="var(--bg-surface)"
                      strokeWidth={18}
                    />
                    {/* Glowing Emerald Win Probability Arc */}
                    <circle
                      cx={WHEEL_CENTER}
                      cy={WHEEL_CENTER}
                      r={WHEEL_RADIUS}
                      fill="none"
                      stroke={upgradeResult && !upgradeResult.won ? 'var(--accent-danger)' : 'var(--accent-primary)'}
                      strokeWidth={18}
                      strokeLinecap="round"
                      strokeDasharray={`${winArcLength} ${WHEEL_CIRC}`}
                      transform={
                        upgradeRollUnder
                          ? `rotate(-90 ${WHEEL_CENTER} ${WHEEL_CENTER})`
                          : `rotate(${-90 + (100 - upgradeWinChance) * 3.6} ${WHEEL_CENTER} ${WHEEL_CENTER})`
                      }
                      style={{
                        transition: 'stroke-dasharray 300ms ease-out',
                        filter: 'drop-shadow(0 0 12px rgba(0, 231, 1, 0.55))',
                      }}
                    />
                    {/* Tick Marks */}
                    {Array.from({ length: 24 }, (_, idx) => {
                      const a = (idx / 24) * Math.PI * 2 - Math.PI / 2
                      const x1 = WHEEL_CENTER + Math.cos(a) * 96
                      const y1 = WHEEL_CENTER + Math.sin(a) * 96
                      const x2 = WHEEL_CENTER + Math.cos(a) * 102
                      const y2 = WHEEL_CENTER + Math.sin(a) * 102
                      return (
                        <line
                          key={idx}
                          x1={x1}
                          y1={y1}
                          x2={x2}
                          y2={y2}
                          stroke="var(--text-muted)"
                          strokeOpacity={idx % 6 === 0 ? 0.7 : 0.28}
                          strokeWidth={idx % 6 === 0 ? 2 : 1}
                        />
                      )
                    })}
                  </svg>

                  {/* Animated Rotating Pointer Needle */}
                  <motion.div
                    className="pointer-events-none absolute inset-0"
                    animate={{ rotate: upgradeAngle }}
                    transition={{
                      duration: upgradeSpinning ? (quick ? 0.45 : 2.05) : 0.25,
                      ease: [0.12, 0.88, 0.16, 1],
                    }}
                  >
                    <div className="absolute left-1/2 top-2 -translate-x-1/2">
                      <div className="h-0 w-0 border-x-[9px] border-t-[18px] border-x-transparent border-t-[var(--accent-gold)] drop-shadow-[0_0_10px_rgba(255,206,0,0.9)]" />
                    </div>
                  </motion.div>

                  {/* Center Readout Hub */}
                  <div className="pointer-events-none absolute flex flex-col items-center justify-center text-center">
                    <span className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                      {upgradeRollUnder ? 'Roll Under' : 'Roll Over'}
                    </span>
                    <span className="mt-0.5 text-3xl font-black text-[var(--accent-primary)] tabular-nums">
                      {upgradeWinChance.toFixed(1)}%
                    </span>
                    <span className="mt-1 rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--accent-gold)] tabular-nums">
                      {upgradeMultiplier}× Target
                    </span>
                  </div>
                </div>

                {/* Flip Arc + Direct Spin Controls */}
                <div className="mt-3 flex w-full items-center gap-2">
                  <button
                    type="button"
                    disabled={upgradeSpinning}
                    onClick={() => {
                      playSound('click')
                      setUpgradeRollUnder((v) => !v)
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] hover:text-white disabled:opacity-40"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    Flip Arc
                  </button>
                  <button
                    type="button"
                    disabled={upgradeSpinning}
                    onClick={() => spinUpgradeWheel()}
                    className="stake-cta-primary flex-1 rounded-xl px-4 py-2 text-xs font-extrabold"
                  >
                    {upgradeSpinning ? 'Spinning Wheel…' : `Spin ${upgradeMultiplier}× Upgrade`}
                  </button>
                </div>
              </div>

              {/* Right Card: Target Higher-Tier Skin */}
              <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[var(--accent-gold)]">
                    Target Finish ({upgradeMultiplier}×)
                  </span>
                  <span className="text-[10px] font-bold uppercase text-[var(--accent-primary)]">
                    {upgradeWinChance}% Chance
                  </span>
                </div>

                {upgradeTargetSkin && (
                  <div className="flex flex-col items-center rounded-xl border border-[var(--accent-gold)]/35 bg-[radial-gradient(circle_at_top,rgba(255,206,0,0.12),transparent_65%),var(--bg-canvas)] p-4 text-center">
                    <SkinThumb
                      src={upgradeTargetSkin.image}
                      alt={upgradeTargetSkin.name}
                      rarity={rarityName(upgradeTargetSkin.rarity)}
                      size={92}
                    />
                    <p className="mt-2.5 text-sm font-black text-white">{upgradeTargetSkin.name}</p>
                    <p
                      className="text-[11px] font-bold uppercase"
                      style={{ color: RARITY_STYLES[rarityName(upgradeTargetSkin.rarity)].hex }}
                    >
                      {upgradeTargetSkin.rarity ?? 'Covert'}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-4 gap-1.5">
                  {UPGRADE_TIERS.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      disabled={upgradeSpinning}
                      onClick={() => {
                        playSound('click')
                        setUpgradeMultiplier(tier)
                      }}
                      className={`rounded-lg border py-1.5 text-xs font-extrabold tabular-nums transition ${
                        upgradeMultiplier === tier
                          ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                          : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-white'
                      }`}
                    >
                      {tier}×
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Upgrade Result Banner */}
            <AnimatePresence>
              {upgradeResult && !upgradeSpinning && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${
                    upgradeResult.won
                      ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/12'
                      : 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/10'
                  }`}
                >
                  <div>
                    <p className="text-sm font-black text-white">
                      {upgradeResult.won
                        ? `UPGRADE HIT! ${upgradeResult.targetItem.name} (+${formatCredits(upgradeResult.awardValue)})`
                        : `Upgrade missed at roll ${upgradeResult.rollPct.toFixed(2)}%`}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Input: {upgradeResult.sourceLabel} · Landed {upgradeResult.rollPct.toFixed(2)}% ({upgradeRollUnder ? `needed ≤ ${upgradeWinChance}%` : `needed ≥ ${(100 - upgradeWinChance).toFixed(2)}%`})
                    </p>
                  </div>
                  <span
                    className={`rounded-lg px-3 py-1 text-xs font-black tabular-nums ${
                      upgradeResult.won
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                        : 'bg-[var(--accent-danger)] text-white'
                    }`}
                  >
                    {upgradeResult.won ? `+${formatCredits(upgradeResult.awardValue)}` : 'MISS'}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* TAB 4: INVENTORY */}
        {tab === 'inventory' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Practice Armory</p>
                <p className="text-xl font-black text-[var(--text-primary)] tabular-nums">
                  {visibleInventory.length} items · <span className="text-[var(--accent-primary)]">{formatCredits(totalInventoryValue)}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={sellableVisibleValue <= 0}
                  onClick={sellAllVisible}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-extrabold text-[var(--accent-primary-ink)] transition hover:brightness-110 disabled:opacity-40"
                >
                  <Coins className="h-3.5 w-3.5" />
                  Sell All ({formatCredits(sellableVisibleValue)})
                </button>
                <button
                  type="button"
                  onClick={exportInventory}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] hover:text-white"
                >
                  Export JSON
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search finishes…"
                className="min-w-[180px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs text-white outline-none focus:border-[var(--accent-secondary)]"
              />
              <select
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value as 'value' | 'rarity' | 'recent')}
                aria-label="Sort inventory"
                className="rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-semibold text-white"
              >
                <option value="value">Sort: Highest Value</option>
                <option value="rarity">Sort: Rarity Tier</option>
                <option value="recent">Sort: Most Recent</option>
              </select>
              <select
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                aria-label="Filter rarity"
                className="rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-semibold text-white"
              >
                <option value="all">All rarities</option>
                <option value="favorite">Favorites (Protected)</option>
                <option value="archived">Archived</option>
                {RARITY_ORDER.map((item) => (
                  <option key={item} value={item}>
                    {RARITY_STYLES[item].label}
                  </option>
                ))}
              </select>
            </div>

            {visibleInventory.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/60 p-8 text-center">
                <p className="text-sm font-bold text-white">No items in your practice inventory yet</p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Open a case to collect finishes, upgrade them on the Wheel, or forge Trade-Up Contracts.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {visibleInventory.map((drop) => {
                  const rk = rarityName(drop.rarity)
                  const style = RARITY_STYLES[rk]
                  return (
                    <div key={drop.id} className={`flex flex-col justify-between rounded-2xl border ${style.border} bg-[var(--bg-panel)] p-3`}>
                      <div className="flex items-center gap-3">
                        <SkinThumb src={String(drop.meta?.image ?? '')} alt={drop.label} rarity={rk} size={74} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-white">{drop.label}</p>
                          <p className="text-[11px] font-bold uppercase" style={{ color: style.hex }}>
                            {drop.rarity}
                          </p>
                          <p className="mt-1 text-sm font-black text-[var(--accent-primary)] tabular-nums">
                            {formatCredits(Number(drop.value ?? 0))}
                          </p>
                          <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                            Wear {Number(drop.meta?.wear ?? 0).toFixed(4)}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-2.5">
                        <button
                          type="button"
                          onClick={() => sellSingle(drop)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--accent-primary)]/15 px-2.5 py-1.5 text-xs font-extrabold text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)] hover:text-[var(--accent-primary-ink)]"
                        >
                          <Coins className="h-3 w-3" />
                          Sell {formatCredits(Number(drop.value ?? 0))}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setUpgradeSourceItemId(drop.id)
                            setTab('upgrade')
                            playSound('click')
                          }}
                          className="rounded-lg border border-[var(--accent-secondary)]/50 bg-[var(--accent-secondary)]/15 px-2 py-1.5 text-xs font-bold text-[#7cc4ff]"
                          title="Send to Upgrade Wheel"
                        >
                          <TrendingUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleMeta(drop, 'favorite')}
                          className={`rounded-lg border px-2 py-1.5 text-xs font-bold ${
                            drop.meta?.favorite
                              ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                              : 'border-[var(--border)] text-[var(--text-secondary)]'
                          }`}
                          title="Favorites are protected from Sell All"
                        >
                          {drop.meta?.favorite ? '★' : '☆'}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleMeta(drop, 'archived')}
                          className="rounded-lg border border-[var(--border)] px-2 py-1.5 text-xs text-[var(--text-muted)] hover:text-white"
                          title={drop.meta?.archived ? 'Unarchive' : 'Archive'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <details
              onToggle={(event) => setCatalogOpen(event.currentTarget.open)}
              className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-4"
            >
              <summary className="cursor-pointer text-xs font-bold text-[var(--text-secondary)]">
                Browse Full Crate Catalog ({manifest.length} crates) · {catalogOpen ? 'Hide' : 'Expand'}
              </summary>
              {catalogOpen && (
                <>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {manifest.slice(catalogPage * 12, catalogPage * 12 + 12).map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        onClick={() => {
                          setSelectedCase(item.id)
                          setTab('open')
                          playSound('click')
                        }}
                        className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-2 text-left transition hover:border-[var(--accent-primary)]"
                      >
                        <SkinThumb src={item.image} alt={item.name} rarity={rarityName(item.tier)} size={72} />
                        <p className="mt-1.5 truncate text-xs font-bold text-white">{item.name}</p>
                        <p className="text-[10px] text-[var(--accent-primary)] tabular-nums">
                          {Number(item.openPriceGc ?? 10).toFixed(2)} GC
                        </p>
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <button
                      type="button"
                      disabled={catalogPage === 0}
                      onClick={() => setCatalogPage((page) => Math.max(0, page - 1))}
                      className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-secondary)] disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <span className="text-xs text-[var(--text-muted)]">
                      Page {catalogPage + 1} / {Math.max(1, Math.ceil(manifest.length / 12))}
                    </span>
                    <button
                      type="button"
                      disabled={(catalogPage + 1) * 12 >= manifest.length}
                      onClick={() => setCatalogPage((page) => page + 1)}
                      className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-secondary)] disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </>
              )}
            </details>
          </div>
        )}

        {/* TAB 5: TRADE-UP CONTRACT */}
        {tab === 'trade' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[var(--accent-secondary)]/45 bg-[radial-gradient(circle_at_top,rgba(20,117,225,0.16),transparent_60%),var(--bg-panel)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#7cc4ff]">
                    <Flame className="h-4 w-4 text-[var(--accent-gold)]" />
                    Trade-Up Contract (5 → 1 Upgrade)
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    Select 5 non-Covert items to forge 1 upgraded higher-rarity finish.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={tradeForging || tradeEligible.length < 5}
                    onClick={autoFillTrade}
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-white transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
                  >
                    Auto-Fill 5
                  </button>
                  <button
                    type="button"
                    disabled={tradeForging || !tradeEvaluation.valid}
                    onClick={forgeTradeUp}
                    className="rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-extrabold text-[var(--accent-primary-ink)] shadow-[0_6px_18px_rgba(0,231,1,0.25)] transition hover:brightness-110 disabled:opacity-40"
                  >
                    {tradeForging ? 'Forging Contract…' : `Forge (${tradeSelected.length}/5)`}
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-5 gap-2">
                {Array.from({ length: 5 }, (_, slotIdx) => {
                  const chosen = selectedTradeDrops[slotIdx]
                  const rk = chosen ? rarityName(chosen.rarity) : 'common'
                  return (
                    <div
                      key={slotIdx}
                      className={`flex min-h-[82px] flex-col items-center justify-center rounded-xl border p-2 text-center ${
                        chosen
                          ? `${RARITY_STYLES[rk].border} ${RARITY_STYLES[rk].bg}`
                          : 'border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60'
                      }`}
                    >
                      {chosen ? (
                        <>
                          <SkinThumb src={String(chosen.meta?.image ?? '')} alt={chosen.label} rarity={rk} size={40} />
                          <p className="mt-1 w-full truncate text-[10px] font-bold text-white">{chosen.label}</p>
                        </>
                      ) : (
                        <span className="text-[11px] font-bold text-[var(--text-muted)]">Slot {slotIdx + 1}</span>
                      )}
                    </div>
                  )
                })}
              </div>

              {tradeSelected.length === 5 && tradeEvaluation.valid && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
                  <span className="text-[var(--text-secondary)]">
                    Upgraded Tier:{' '}
                    <strong style={{ color: RARITY_STYLES[tradeEvaluation.targetRarity].hex }}>
                      {RARITY_STYLES[tradeEvaluation.targetRarity].label}
                    </strong>
                  </span>
                  <span className="font-bold text-[var(--accent-primary)] tabular-nums">
                    Est. Return ~{formatCredits(tradeEvaluation.estimatedValue)}
                  </span>
                </div>
              )}
            </div>

            <AnimatePresence>
              {tradeForging && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[var(--accent-gold)]/50 bg-[var(--bg-panel)] p-8 text-center"
                >
                  <motion.div
                    animate={{ rotate: 360, scale: [1, 1.15, 1] }}
                    transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
                    className="grid h-14 w-14 place-items-center rounded-full border-2 border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                  >
                    <Repeat className="h-6 w-6" />
                  </motion.div>
                  <p className="text-sm font-black uppercase tracking-widest text-[var(--accent-gold)]">
                    Forging Upgraded Finish…
                  </p>
                </motion.div>
              )}

              {!tradeForging && tradeReveal && (
                <motion.div
                  initial={{ opacity: 0, y: 14, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--accent-gold)]/60 bg-[radial-gradient(circle_at_left,rgba(255,206,0,0.18),transparent_55%),var(--bg-panel)] p-4"
                >
                  <div className="flex items-center gap-4">
                    <SkinThumb
                      src={String(tradeReveal.meta?.image ?? '')}
                      alt={tradeReveal.label}
                      rarity={rarityName(tradeReveal.rarity)}
                      size={88}
                    />
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-[var(--accent-gold)]">
                        Trade-Up Forged Reveal
                      </p>
                      <h3 className="mt-1 text-xl font-black text-white">{tradeReveal.label}</h3>
                      <p className="text-xs font-bold" style={{ color: RARITY_STYLES[rarityName(tradeReveal.rarity)].hex }}>
                        {tradeReveal.rarity} · Wear {Number(tradeReveal.meta?.wear ?? 0).toFixed(4)}
                      </p>
                      <p className="mt-1 text-base font-black text-[var(--accent-primary)] tabular-nums">
                        {formatCredits(Number(tradeReveal.value ?? 0))}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      sellSingle(tradeReveal)
                      setTradeReveal(null)
                    }}
                    className="rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-extrabold text-[var(--accent-primary-ink)]"
                  >
                    Sell Forged Item
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {tradeEligible.map((drop) => {
                const selected = tradeSelected.includes(drop.id)
                const rk = rarityName(drop.rarity)
                return (
                  <button
                    type="button"
                    key={drop.id}
                    onClick={() => toggleTrade(drop.id)}
                    className={`flex items-center gap-3 rounded-xl border p-2.5 text-left transition ${
                      selected
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 shadow-[0_0_16px_rgba(0,231,1,0.16)]'
                        : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--text-muted)]'
                    }`}
                  >
                    <SkinThumb src={String(drop.meta?.image ?? '')} alt={drop.label} rarity={rk} size={54} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-white">{drop.label}</p>
                      <p className="text-[10px] font-bold uppercase" style={{ color: RARITY_STYLES[rk].hex }}>
                        {drop.rarity}
                      </p>
                      <p className="text-xs font-extrabold text-[var(--accent-primary)] tabular-nums">
                        {formatCredits(Number(drop.value ?? 0))}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(battleBigWin)}
        amount={battleBigWin?.amount ?? 0}
        multiplier={battleBigWin?.multiplier}
        onClose={() => setBattleBigWin(null)}
      />
    </GameWorkspace>
  )
}
