import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ArrowUpRight, Coins, Crown, Flame, Package, Repeat, Sparkles, Swords, Trash2 } from 'lucide-react'
import confetti from 'canvas-confetti'
import { GameWorkspace } from '../../ui'
import { CaseArt, PixiCaseReel, type CaseReelItem } from '../../engines/showcase'
import { nextFloat, nextInt, nextRange } from '../../core/rng'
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
  seats: ReadonlyArray<Pick<CaseBattleSeat, 'id' | 'name' | 'isHuman' | 'totalValue'>>,
): CaseBattleResolution {
  if (!seats.length) {
    return { winnerIds: [], winningScore: 0, totalPot: 0, payoutPerWinner: 0, humanWon: false, humanPayout: 0 }
  }
  const totalPot = round2(seats.reduce((sum, s) => sum + Math.max(0, s.totalValue), 0))
  const winningScore = round2(Math.max(...seats.map((s) => s.totalValue)))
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
  }
}

export function evaluateTradeUpContract(items: readonly CaseDrop[]): TradeUpResolution {
  if (items.length !== 5) {
    return { valid: false, reason: 'Select exactly 5 items to forge a Trade-Up Contract.', targetTier: 1, targetRarity: 'common', estimatedValue: 0 }
  }
  const tiers = items.map((item) => Number(item.meta?.rarityTier ?? rarityTier(item.rarity)))
  const maxTier = Math.max(...tiers)
  if (maxTier >= 6) {
    return { valid: false, reason: 'Mythic / Covert items are already top tier and cannot be traded up.', targetTier: 6, targetRarity: 'mythic', estimatedValue: 0 }
  }
  const targetTier = Math.min(6, maxTier + 1)
  const targetRarity = RARITY_ORDER[targetTier - 1]
  const totalInput = items.reduce((sum, item) => sum + Math.max(1, Number(item.value ?? 1)), 0)
  const estimatedValue = round2(totalInput * 1.18)
  return { valid: true, targetTier, targetRarity, estimatedValue }
}

function itemPracticeValue(item: ManifestItem, unitStake: number): number {
  const baseMult = Number(item.multiplier ?? item.valueGc ?? 1)
  // Scale value cleanly with unitStake so both default open prices and custom BetDock stakes feel accurate
  const raw = unitStake * Math.max(0.25, baseMult * 0.28)
  return round2(Math.max(0.5, raw))
}

function parseHexColor(color?: string, rarity?: RarityKey): number {
  const fallback = rarity ? RARITY_STYLES[rarity].hex : '#4b69ff'
  const clean = String(color ?? fallback).replace('#', '')
  const parsed = Number.parseInt(clean, 16)
  return Number.isFinite(parsed) ? parsed : 0x4b69ff
}

export function CasesGame() {
  const [manifest, setManifest] = useState<ManifestCase[]>(fallbackCases)
  const [selectedCase, setSelectedCase] = useState(fallbackCases[0].id)
  const [tab, setTab] = useState<'open' | 'battles' | 'inventory' | 'trade'>('open')

  // Open Cases state
  const [quantity, setQuantity] = useState<1 | 3 | 5>(1)
  const [quick, setQuick] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [reveal, setReveal] = useState<Array<{ drop: CaseDrop; reelIndex: number }>>([])
  const [rollUpValue, setRollUpValue] = useState(0)
  const [revealSold, setRevealSold] = useState(false)
  const [spinNonce, setSpinNonce] = useState(0)

  // Case Battles state
  const [battleFormat, setBattleFormat] = useState<'1v1' | '4way'>('1v1')
  const [battleRounds, setBattleRounds] = useState<1 | 2 | 3 | 4 | 5>(3)
  const [battleActive, setBattleActive] = useState(false)
  const [battleRoundIndex, setBattleRoundIndex] = useState(0)
  const [battleSeats, setBattleSeats] = useState<CaseBattleSeat[]>([])
  const [battleCurrentReelIndices, setBattleCurrentReelIndices] = useState<number[]>([])
  const [battleResolution, setBattleResolution] = useState<CaseBattleResolution | null>(null)
  const [battleSpinKey, setBattleSpinKey] = useState(0)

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

  const inventory = useWalletStore((state) => state.caseInventory)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const addCaseDrop = useWalletStore((state) => state.addCaseDrop)
  const updateCaseInventory = useWalletStore((state) => state.updateCaseInventory)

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

  const reelItems = useMemo<CaseReelItem[]>(
    () =>
      caseItems.map((item) => {
        const r = rarityName(item.rarity)
        return {
          id: item.id,
          label: item.name,
          rarity: r,
          color: parseHexColor(item.color, r),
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

  // Animated roll-up counter when reveal lands
  useEffect(() => {
    if (spinning || reveal.length === 0) return
    const target = round2(reveal.reduce((sum, entry) => sum + Number(entry.drop.value ?? 0), 0))
    let frame = 0
    const steps = 18
    const timer = window.setInterval(() => {
      frame += 1
      const progress = Math.min(1, frame / steps)
      setRollUpValue(round2(target * (1 - Math.pow(1 - progress, 3))))
      if (progress >= 1) window.clearInterval(timer)
    }, 24)
    return () => window.clearInterval(timer)
  }, [spinning, reveal])

  // Open Cases (1x, 3x, 5x simultaneous reels)
  const openCases = (stake: number) => {
    const totalStake = round2(stake * quantity)
    if (spinning || battleActive || !activeCase || !placeStake(totalStake, game)) return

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
    playSound('spin')

    const spinDuration = quick ? 480 : 2500
    scheduleTimer(() => {
      setSpinning(false)
      picks.forEach((p) => addCaseDrop(p.drop))
      const totalValue = round2(picks.reduce((sum, p) => sum + Number(p.drop.value ?? 0), 0))
      const hasHighRarity = picks.some((p) => rarityTier(p.drop.rarity) >= 5)
      playSound(hasHighRarity || totalValue >= totalStake * 2 ? 'bigwin' : 'drop')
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

  // Case Battles (1v1 or 4-Way vs named practice bots)
  const startCaseBattle = (stakePerRound: number) => {
    if (battleActive || spinning || !activeCase) return
    const totalEntry = round2(stakePerRound * battleRounds)
    if (!placeStake(totalEntry, game)) return

    const seatCount = battleFormat === '1v1' ? 2 : 4
    const initialSeats: CaseBattleSeat[] = [
      { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
      ...BOT_NAMES.slice(0, seatCount - 1).map((botName, i) => ({
        id: `bot-${i}`,
        name: botName,
        isHuman: false,
        drops: [],
        totalValue: 0,
      })),
    ]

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
      playSound('spin')

      const spinDuration = quick ? 560 : 2100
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
        playSound('drop')

        if (roundIdx + 1 < battleRounds) {
          scheduleTimer(() => runRound(roundIdx + 1, updatedSeats), quick ? 350 : 650)
        } else {
          const resolution = resolveCaseBattle(updatedSeats)
          setBattleResolution(resolution)
          setBattleActive(false)
          if (resolution.humanWon && resolution.humanPayout > 0) {
            creditReturn(resolution.humanPayout, game, {
              mode: 'battle',
              format: battleFormat,
              rounds: battleRounds,
              pot: resolution.totalPot,
            })
            playSound('bigwin')
            confetti({ particleCount: 120, spread: 85, origin: { y: 0.5 } })
          } else {
            playSound('lose')
          }

          const battleResult: BetResult = {
            id: `battle-${Date.now()}`,
            game,
            stake: totalEntry,
            payout: resolution.humanPayout,
            net: round2(resolution.humanPayout - totalEntry),
            multiplier: totalEntry ? round2(resolution.humanPayout / totalEntry) : 0,
            won: resolution.humanWon,
            createdAt: Date.now(),
            meta: {
              mode: 'battle',
              format: battleFormat,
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

  const handleWorkspacePlay = (stake: number) => {
    if (tab === 'battles') {
      startCaseBattle(stake)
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
    if (totalCredit > 0) creditReturn(totalCredit, game, { action: 'sell-all', count: sellable.length })
    playSound('cashout')
  }

  const toggleMeta = (drop: CaseDrop, key: 'favorite' | 'archived') => {
    updateCaseInventory((items) =>
      items.map((item) => (item.id === drop.id ? { ...item, meta: { ...item.meta, [key]: !Boolean(item.meta?.[key]) } } : item)),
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

  // Trade-Up Contract (5 items -> upgraded higher-rarity item with suspense reveal)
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
    }, 1100)
  }

  const totalInventoryValue = useMemo(
    () => round2(visibleInventory.reduce((sum, item) => sum + Number(item.value ?? 0), 0)),
    [visibleInventory],
  )
  const sellableVisibleValue = useMemo(
    () => round2(visibleInventory.filter((i) => !i.meta?.favorite).reduce((sum, item) => sum + Number(item.value ?? 0), 0)),
    [visibleInventory],
  )

  const leaderScore = useMemo(
    () => (battleSeats.length ? Math.max(...battleSeats.map((s) => s.totalValue)) : 0),
    [battleSeats],
  )

  const dockChildren = (
    <div className="space-y-3">
      <div>
        <label htmlFor="case-select-dock" className="mb-1 block text-[11px] font-semibold text-[#b1bad3]">
          Crate Selection
        </label>
        <select
          id="case-select-dock"
          disabled={spinning || battleActive}
          value={selectedCase}
          onChange={(event) => setSelectedCase(event.target.value)}
          className="w-full rounded-lg border border-[#2f4553] bg-[#0f212e] px-2.5 py-2 text-xs font-semibold text-white outline-none focus:border-[#1475e1] disabled:opacity-50"
        >
          {manifest.slice(0, 32).map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>

      {tab === 'battles' ? (
        <>
          <div>
            <span className="mb-1 block text-[11px] font-semibold text-[#b1bad3]">Battle Format</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(['1v1', '4way'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={battleActive}
                  onClick={() => setBattleFormat(fmt)}
                  className={`rounded-lg border py-2 text-xs font-bold transition ${
                    battleFormat === fmt
                      ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                      : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3] hover:text-white'
                  } disabled:opacity-40`}
                >
                  {fmt === '1v1' ? '1v1 Duel' : '4-Way Pot'}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="mb-1 block text-[11px] font-semibold text-[#b1bad3]">Battle Rounds ({battleRounds})</span>
            <div className="grid grid-cols-5 gap-1">
              {([1, 2, 3, 4, 5] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={battleActive}
                  onClick={() => setBattleRounds(r)}
                  className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                    battleRounds === r
                      ? 'border-[#1475e1] bg-[#1475e1]/20 text-white'
                      : 'border-[#2f4553] bg-[#0f212e] text-[#7f94a8] hover:text-white'
                  } disabled:opacity-40`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div>
          <span className="mb-1 block text-[11px] font-semibold text-[#b1bad3]">Simultaneous Reels</span>
          <div className="grid grid-cols-3 gap-1.5">
            {([1, 3, 5] as const).map((value) => (
              <button
                type="button"
                key={value}
                disabled={spinning}
                onClick={() => setQuantity(value)}
                className={`rounded-lg border py-2 text-xs font-bold transition ${
                  quantity === value
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3] hover:text-white'
                } disabled:opacity-40`}
              >
                {value}×
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#2f4553] bg-[#0f212e] px-3 py-2 text-xs text-[#b1bad3]">
        <span>Turbo Spin</span>
        <input
          type="checkbox"
          checked={quick}
          onChange={(event) => setQuick(event.target.checked)}
          className="h-4 w-4 accent-[#00e701]"
        />
      </label>

      <div className="rounded-lg border border-[#2f4553] bg-[#1a2c38] px-3 py-2 text-[11px] text-[#7f94a8]">
        {tab === 'battles'
          ? `Entry = stake × ${battleRounds} round${battleRounds > 1 ? 's' : ''}. Winner claims the full battle pot.`
          : `Opens ${quantity}× ${activeCase?.name ?? 'crate'} simultaneously. Keep or sell drops in Inventory.`}
      </div>
    </div>
  )

  return (
    <GameWorkspace
      game={game}
      onPlay={handleWorkspacePlay}
      results={results}
      activeRound={spinning || battleActive}
      supportsAuto={false}
      betDockChildren={dockChildren}
    >
      <div className="space-y-4">
        {/* 4-Tab Navigation Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#2f4553] pb-3">
          {(
            [
              { id: 'open', label: 'Open Cases', icon: Package },
              { id: 'battles', label: 'Case Battles', icon: Swords },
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
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold tracking-wide transition ${
                tab === id
                  ? 'bg-[#00e701] text-[#0f212e] shadow-[0_6px_18px_rgba(0,231,1,0.28)]'
                  : 'border border-[#2f4553] bg-[#0f212e] text-[#b1bad3] hover:bg-[#213743] hover:text-white'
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
            <div className="grid gap-4 rounded-2xl border border-[#2f4553] bg-[#0f212e]/85 p-4 md:grid-cols-[150px_1fr]">
              <CaseArt src={activeCase?.image} alt={activeCase?.name} rarity={rarityName(activeCase?.tier)} size={142} loading="eager" />
              <div className="flex flex-col justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#213743] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#00e701]">
                      Cases 2.0
                    </span>
                    <span className="rounded-md bg-[#213743] px-2 py-0.5 text-[10px] font-semibold text-[#b1bad3]">
                      {caseItems.length} finishes
                    </span>
                    <span className="rounded-md bg-[#1475e1]/20 px-2 py-0.5 text-[10px] font-bold text-[#7cc4ff]">
                      {quantity}× Reels Active
                    </span>
                  </div>
                  <h2 className="mt-2 text-2xl font-black text-white">{activeCase?.name}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#b1bad3]">
                    {activeCase?.description ?? 'Simultaneous rarity-weighted reel pulls with live practice value roll-ups.'}
                  </p>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
                  <span className="rounded-lg border border-[#2f4553] bg-[#1a2c38] px-3 py-1.5 font-semibold text-[#ffce00]">
                    Guide Price: {Number(activeCase?.openPriceGc ?? 10).toFixed(2)} GC
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(['rare', 'epic', 'legendary', 'mythic'] as RarityKey[]).map((rk) => (
                      <span
                        key={rk}
                        className="inline-flex items-center gap-1 rounded-md border border-[#2f4553] bg-[#1a2c38] px-2 py-1 text-[10px] font-bold text-[#b1bad3]"
                      >
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: RARITY_STYLES[rk].hex }} />
                        {RARITY_STYLES[rk].label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* 1x, 3x, or 5x Simultaneous Animated Reels */}
            <div className={`grid gap-3 ${quantity === 1 ? 'grid-cols-1' : 'grid-cols-1'}`}>
              {Array.from({ length: quantity }, (_, slotIndex) => {
                const slotPick = reveal[slotIndex]
                return (
                  <div
                    key={`open-slot-${slotIndex}-${activeCase?.id}-${spinNonce}`}
                    className="relative overflow-hidden rounded-2xl border border-[#2f4553] bg-[#0f212e] p-1.5"
                  >
                    {quantity > 1 && (
                      <span className="pointer-events-none absolute left-3 top-2.5 z-10 rounded-md bg-[#0f212e]/90 px-2 py-0.5 text-[10px] font-extrabold text-[#b1bad3]">
                        Reel #{slotIndex + 1}
                      </span>
                    )}
                    <PixiCaseReel
                      items={reelItems}
                      spinning={spinning}
                      selectedIndex={slotPick?.reelIndex}
                      durationMs={quick ? 450 : 2200 + slotIndex * 110}
                      compact={quantity >= 3}
                    />
                  </div>
                )
              })}
            </div>

            {/* Total Win Celebration + Unboxed Cards */}
            <AnimatePresence>
              {!spinning && reveal.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 12, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0 }}
                  className="space-y-3 rounded-2xl border border-[#00e701]/40 bg-[radial-gradient(circle_at_top,rgba(0,231,1,0.14),transparent_60%),#0f212e] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Sparkles className="h-5 w-5 text-[#00e701]" />
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#b1bad3]">
                          Unboxed Practice Value ({reveal.length} {reveal.length === 1 ? 'item' : 'items'})
                        </p>
                        <p className="text-2xl font-black text-[#00e701] tabular-nums">
                          {formatCredits(rollUpValue)}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={revealSold}
                        onClick={quickSellReveal}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-extrabold text-[#0f212e] transition hover:brightness-110 disabled:opacity-40"
                      >
                        <Coins className="h-3.5 w-3.5" />
                        {revealSold ? 'Sold to Practice Wallet' : `Quick Sell (+${formatCredits(rollUpValue)})`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('inventory')}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#2f4553] bg-[#213743] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#2f4553]"
                      >
                        View Inventory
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
                          <CaseArt src={String(drop.meta?.image ?? '')} alt={drop.label} rarity={rk} size={62} loading="eager" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-white">{drop.label}</p>
                            <p className="text-[11px] font-bold uppercase" style={{ color: style.hex }}>
                              {drop.rarity}
                            </p>
                            <div className="mt-1 flex items-center justify-between text-xs">
                              <span className="font-extrabold text-[#00e701] tabular-nums">
                                {formatCredits(Number(drop.value ?? 0))}
                              </span>
                              <span className="text-[10px] text-[#7f94a8] tabular-nums">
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
          </div>
        )}

        {/* TAB 2: CASE BATTLES */}
        {tab === 'battles' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2f4553] bg-[#0f212e]/90 p-4">
              <div className="flex items-center gap-3">
                <CaseArt src={activeCase?.image} alt={activeCase?.name} rarity={rarityName(activeCase?.tier)} size={72} loading="eager" />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#1475e1]/20 px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#7cc4ff]">
                      <Swords className="h-3 w-3" /> {battleFormat === '1v1' ? '1v1 Battle' : '4-Way Battle'}
                    </span>
                    <span className="rounded-md bg-[#213743] px-2 py-0.5 text-[10px] font-bold text-[#ffce00]">
                      {battleActive
                        ? `Round ${battleRoundIndex} / ${battleRounds}`
                        : `${battleRounds} Round${battleRounds > 1 ? 's' : ''} Ready`}
                    </span>
                  </div>
                  <h2 className="mt-1 text-xl font-black text-white">{activeCase?.name} Arena</h2>
                  <p className="text-xs text-[#b1bad3]">
                    Synced reel pulls vs {battleFormat === '1v1' ? 'KestrelBot' : 'KestrelBot, ViperBot & ApexBot'}. Highest total claims the entire pot.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-[#2f4553] bg-[#1a2c38] px-4 py-2.5 text-right">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#7f94a8]">Live Battle Pot</p>
                <p className="text-xl font-black text-[#00e701] tabular-nums">
                  {formatCredits(round2(battleSeats.reduce((sum, s) => sum + s.totalValue, 0)))}
                </p>
              </div>
            </div>

            {/* Battle Winner Banner */}
            {battleResolution && !battleActive && (
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${
                  battleResolution.humanWon
                    ? 'border-[#00e701]/60 bg-[#00e701]/12'
                    : 'border-[#ed4163]/50 bg-[#ed4163]/10'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Crown className={`h-6 w-6 ${battleResolution.humanWon ? 'text-[#ffce00]' : 'text-[#ed4163]'}`} />
                  <div>
                    <p className="text-base font-black text-white">
                      {battleResolution.humanWon
                        ? `Victory! You won the ${formatCredits(battleResolution.humanPayout)} pot!`
                        : `${battleSeats
                            .filter((s) => battleResolution.winnerIds.includes(s.id))
                            .map((s) => s.name)
                            .join(' & ')} claimed the ${formatCredits(battleResolution.totalPot)} pot.`}
                    </p>
                    <p className="text-xs text-[#b1bad3]">
                      Winning tally: {formatCredits(battleResolution.winningScore)} across {battleRounds} round{battleRounds > 1 ? 's' : ''}.
                    </p>
                  </div>
                </div>
                <span className="rounded-lg bg-[#0f212e] px-3 py-1.5 text-xs font-extrabold text-[#00e701] tabular-nums">
                  Pot: {formatCredits(battleResolution.totalPot)}
                </span>
              </motion.div>
            )}

            {/* Battle Seat Grid */}
            <div className={`grid gap-3 ${battleFormat === '1v1' ? 'md:grid-cols-2' : 'md:grid-cols-2'}`}>
              {(battleSeats.length
                ? battleSeats
                : [
                    { id: 'human', name: 'You', isHuman: true, drops: [], totalValue: 0 },
                    ...BOT_NAMES.slice(0, battleFormat === '1v1' ? 1 : 3).map((name, i) => ({
                      id: `bot-${i}`,
                      name,
                      isHuman: false,
                      drops: [],
                      totalValue: 0,
                    })),
                  ]
              ).map((seat, seatIdx) => {
                const isWinner = battleResolution?.winnerIds.includes(seat.id)
                const isLeader = leaderScore > 0 && Math.abs(seat.totalValue - leaderScore) < 0.005
                return (
                  <div
                    key={seat.id}
                    className={`space-y-2.5 rounded-2xl border p-3 transition ${
                      isWinner
                        ? 'border-[#00e701] bg-[#00e701]/10 shadow-[0_0_24px_rgba(0,231,1,0.18)]'
                        : isLeader
                          ? 'border-[#ffce00]/60 bg-[#0f212e]'
                          : 'border-[#2f4553] bg-[#0f212e]/90'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={`grid h-7 w-7 place-items-center rounded-full text-xs font-black ${
                            seat.isHuman
                              ? 'bg-[#00e701] text-[#0f212e]'
                              : 'bg-[#213743] text-[#b1bad3]'
                          }`}
                        >
                          {seat.name[0]}
                        </span>
                        <div>
                          <p className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                            {seat.name}
                            {(isWinner || isLeader) && <Crown className="h-3.5 w-3.5 text-[#ffce00]" />}
                          </p>
                          <p className="text-[10px] text-[#7f94a8]">
                            {seat.isHuman ? 'Player Seat' : 'Practice Bot'}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] uppercase tracking-wider text-[#7f94a8]">Total</p>
                        <p className="text-base font-black text-[#00e701] tabular-nums">
                          {formatCredits(seat.totalValue)}
                        </p>
                      </div>
                    </div>

                    <PixiCaseReel
                      key={`battle-reel-${seat.id}-${battleSpinKey}`}
                      items={reelItems}
                      spinning={battleActive}
                      selectedIndex={battleCurrentReelIndices[seatIdx]}
                      durationMs={quick ? 520 : 1950}
                      compact
                      height={120}
                      seatLabel={seat.name}
                    />

                    {/* Seat round-by-round drop log */}
                    {seat.drops.length > 0 && (
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                        {seat.drops.map((d, rIdx) => {
                          const rk = rarityName(d.rarity)
                          return (
                            <div
                              key={d.id}
                              className={`rounded-lg border ${RARITY_STYLES[rk].border} ${RARITY_STYLES[rk].bg} px-2 py-1.5`}
                            >
                              <p className="truncate text-[10px] font-bold text-white">
                                R{rIdx + 1}: {d.label}
                              </p>
                              <p className="text-[10px] font-extrabold text-[#00e701] tabular-nums">
                                {formatCredits(Number(d.value ?? 0))}
                              </p>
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

        {/* TAB 3: INVENTORY */}
        {tab === 'inventory' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2f4553] bg-[#0f212e] p-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#7f94a8]">Practice Armory</p>
                <p className="text-xl font-black text-white tabular-nums">
                  {visibleInventory.length} items · <span className="text-[#00e701]">{formatCredits(totalInventoryValue)}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={sellableVisibleValue <= 0}
                  onClick={sellAllVisible}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-extrabold text-[#0f212e] transition hover:brightness-110 disabled:opacity-40"
                >
                  <Coins className="h-3.5 w-3.5" />
                  Sell All ({formatCredits(sellableVisibleValue)})
                </button>
                <button
                  type="button"
                  onClick={exportInventory}
                  className="rounded-xl border border-[#2f4553] bg-[#213743] px-3 py-2 text-xs font-bold text-[#b1bad3] hover:text-white"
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
                className="min-w-[180px] flex-1 rounded-xl border border-[#2f4553] bg-[#0f212e] px-3 py-2 text-xs text-white outline-none focus:border-[#1475e1]"
              />
              <select
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value as 'value' | 'rarity' | 'recent')}
                aria-label="Sort inventory"
                className="rounded-xl border border-[#2f4553] bg-[#0f212e] px-3 py-2 text-xs font-semibold text-white"
              >
                <option value="value">Sort: Highest Value</option>
                <option value="rarity">Sort: Rarity Tier</option>
                <option value="recent">Sort: Most Recent</option>
              </select>
              <select
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                aria-label="Filter rarity"
                className="rounded-xl border border-[#2f4553] bg-[#0f212e] px-3 py-2 text-xs font-semibold text-white"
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
              <div className="rounded-2xl border border-dashed border-[#2f4553] bg-[#0f212e]/60 p-8 text-center">
                <p className="text-sm font-bold text-white">No items in your practice inventory yet</p>
                <p className="mt-1 text-xs text-[#7f94a8]">Open a case to collect finishes, sell for practice credits, or forge Trade-Up Contracts.</p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {visibleInventory.map((drop) => {
                  const rk = rarityName(drop.rarity)
                  const style = RARITY_STYLES[rk]
                  return (
                    <div key={drop.id} className={`flex flex-col justify-between rounded-2xl border ${style.border} bg-[#0f212e] p-3`}>
                      <div className="flex items-center gap-3">
                        <CaseArt src={String(drop.meta?.image ?? '')} alt={drop.label} rarity={rk} size={74} loading="eager" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-white">{drop.label}</p>
                          <p className="text-[11px] font-bold uppercase" style={{ color: style.hex }}>
                            {drop.rarity}
                          </p>
                          <p className="mt-1 text-sm font-black text-[#00e701] tabular-nums">
                            {formatCredits(Number(drop.value ?? 0))}
                          </p>
                          <p className="text-[10px] text-[#7f94a8] tabular-nums">
                            Wear {Number(drop.meta?.wear ?? 0).toFixed(4)}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#2f4553] pt-2.5">
                        <button
                          type="button"
                          onClick={() => sellSingle(drop)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#00e701]/15 px-2.5 py-1.5 text-xs font-extrabold text-[#00e701] transition hover:bg-[#00e701] hover:text-[#0f212e]"
                        >
                          <Coins className="h-3 w-3" />
                          Sell {formatCredits(Number(drop.value ?? 0))}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleMeta(drop, 'favorite')}
                          className={`rounded-lg border px-2 py-1.5 text-xs font-bold ${
                            drop.meta?.favorite
                              ? 'border-[#ffce00]/60 bg-[#ffce00]/15 text-[#ffce00]'
                              : 'border-[#2f4553] text-[#b1bad3]'
                          }`}
                          title="Favorites are protected from Sell All"
                        >
                          {drop.meta?.favorite ? '★' : '☆'}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleMeta(drop, 'archived')}
                          className="rounded-lg border border-[#2f4553] px-2 py-1.5 text-xs text-[#7f94a8] hover:text-white"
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
              className="rounded-2xl border border-[#2f4553] bg-[#0f212e]/70 p-4"
            >
              <summary className="cursor-pointer text-xs font-bold text-[#b1bad3]">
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
                        className="rounded-xl border border-[#2f4553] bg-[#1a2c38] p-2 text-left transition hover:border-[#00e701]"
                      >
                        <CaseArt src={item.image} alt={item.name} rarity={rarityName(item.tier)} size={72} loading="eager" />
                        <p className="mt-1.5 truncate text-xs font-bold text-white">{item.name}</p>
                        <p className="text-[10px] text-[#00e701] tabular-nums">{Number(item.openPriceGc ?? 10).toFixed(2)} GC</p>
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <button
                      type="button"
                      disabled={catalogPage === 0}
                      onClick={() => setCatalogPage((page) => Math.max(0, page - 1))}
                      className="rounded-lg border border-[#2f4553] px-3 py-1.5 text-xs text-[#b1bad3] disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <span className="text-xs text-[#7f94a8]">
                      Page {catalogPage + 1} / {Math.max(1, Math.ceil(manifest.length / 12))}
                    </span>
                    <button
                      type="button"
                      disabled={(catalogPage + 1) * 12 >= manifest.length}
                      onClick={() => setCatalogPage((page) => page + 1)}
                      className="rounded-lg border border-[#2f4553] px-3 py-1.5 text-xs text-[#b1bad3] disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </>
              )}
            </details>
          </div>
        )}

        {/* TAB 4: TRADE-UP CONTRACT (5 items -> upgraded rarity with suspense reveal) */}
        {tab === 'trade' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#1475e1]/45 bg-[radial-gradient(circle_at_top,rgba(20,117,225,0.16),transparent_60%),#0f212e] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#7cc4ff]">
                    <Flame className="h-4 w-4 text-[#ffce00]" />
                    Trade-Up Contract (5 → 1 Upgrade)
                  </p>
                  <p className="mt-1 text-xs text-[#b1bad3]">
                    Select 5 non-Covert items of the same or lower rarity tier to forge 1 upgraded higher-rarity finish.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={tradeForging || tradeEligible.length < 5}
                    onClick={autoFillTrade}
                    className="rounded-lg border border-[#2f4553] bg-[#213743] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#2f4553] disabled:opacity-40"
                  >
                    Auto-Fill 5
                  </button>
                  <button
                    type="button"
                    disabled={tradeForging || !tradeEvaluation.valid}
                    onClick={forgeTradeUp}
                    className="rounded-xl bg-[#00e701] px-4 py-2 text-xs font-extrabold text-[#0f212e] shadow-[0_6px_18px_rgba(0,231,1,0.25)] transition hover:brightness-110 disabled:opacity-40"
                  >
                    {tradeForging ? 'Forging Contract…' : `Forge (${tradeSelected.length}/5)`}
                  </button>
                </div>
              </div>

              {/* 5 Contract Slots */}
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
                          : 'border-dashed border-[#2f4553] bg-[#1a2c38]/60'
                      }`}
                    >
                      {chosen ? (
                        <>
                          <CaseArt src={String(chosen.meta?.image ?? '')} alt={chosen.label} rarity={rk} size={40} loading="eager" />
                          <p className="mt-1 w-full truncate text-[10px] font-bold text-white">{chosen.label}</p>
                        </>
                      ) : (
                        <span className="text-[11px] font-bold text-[#7f94a8]">Slot {slotIdx + 1}</span>
                      )}
                    </div>
                  )
                })}
              </div>

              {tradeSelected.length === 5 && tradeEvaluation.valid && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2f4553] bg-[#1a2c38] px-3 py-2 text-xs">
                  <span className="text-[#b1bad3]">
                    Upgraded Tier:{' '}
                    <strong style={{ color: RARITY_STYLES[tradeEvaluation.targetRarity].hex }}>
                      {RARITY_STYLES[tradeEvaluation.targetRarity].label}
                    </strong>
                  </span>
                  <span className="font-bold text-[#00e701] tabular-nums">
                    Est. Return ~{formatCredits(tradeEvaluation.estimatedValue)}
                  </span>
                </div>
              )}
            </div>

            {/* Suspense Forging Animation & Reveal */}
            <AnimatePresence>
              {tradeForging && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#ffce00]/50 bg-[#0f212e] p-8 text-center"
                >
                  <motion.div
                    animate={{ rotate: 360, scale: [1, 1.15, 1] }}
                    transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
                    className="grid h-14 w-14 place-items-center rounded-full border-2 border-[#00e701] bg-[#00e701]/15 text-[#00e701]"
                  >
                    <Repeat className="h-6 w-6" />
                  </motion.div>
                  <p className="text-sm font-black uppercase tracking-widest text-[#ffce00]">
                    Forging Upgraded Finish…
                  </p>
                </motion.div>
              )}

              {!tradeForging && tradeReveal && (
                <motion.div
                  initial={{ opacity: 0, y: 14, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#ffce00]/60 bg-[radial-gradient(circle_at_left,rgba(255,206,0,0.18),transparent_55%),#0f212e] p-4"
                >
                  <div className="flex items-center gap-4">
                    <CaseArt
                      src={String(tradeReveal.meta?.image ?? '')}
                      alt={tradeReveal.label}
                      rarity={rarityName(tradeReveal.rarity)}
                      size={88}
                      loading="eager"
                    />
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-[#ffce00]">
                        Trade-Up Forged Reveal
                      </p>
                      <h3 className="mt-1 text-xl font-black text-white">{tradeReveal.label}</h3>
                      <p className="text-xs font-bold" style={{ color: RARITY_STYLES[rarityName(tradeReveal.rarity)].hex }}>
                        {tradeReveal.rarity} · Wear {Number(tradeReveal.meta?.wear ?? 0).toFixed(4)}
                      </p>
                      <p className="mt-1 text-base font-black text-[#00e701] tabular-nums">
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
                    className="rounded-xl bg-[#00e701] px-4 py-2 text-xs font-extrabold text-[#0f212e]"
                  >
                    Sell Forged Item
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Selectable Inventory Items for Trade-Up */}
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
                        ? 'border-[#00e701] bg-[#00e701]/15 shadow-[0_0_16px_rgba(0,231,1,0.16)]'
                        : 'border-[#2f4553] bg-[#0f212e] hover:border-[#405b6d]'
                    }`}
                  >
                    <CaseArt src={String(drop.meta?.image ?? '')} alt={drop.label} rarity={rk} size={54} loading="eager" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-white">{drop.label}</p>
                      <p className="text-[10px] font-bold uppercase" style={{ color: RARITY_STYLES[rk].hex }}>
                        {drop.rarity}
                      </p>
                      <p className="text-xs font-extrabold text-[#00e701] tabular-nums">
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
    </GameWorkspace>
  )
}
