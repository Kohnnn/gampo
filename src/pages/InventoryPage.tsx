import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Check,
  CheckSquare,
  Coins,
  Copy,
  Eye,
  Lock,
  Package,
  Repeat,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
  Trophy,
  Unlock,
  X,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { triggerHaptic } from '../core/haptics'
import { formatCredits, round2 } from '../core/format'
import type { CaseDrop } from '../core/types'
import { useWalletStore } from '../core/walletStore'
import { resolveCaseImageUrl } from '../engines/showcase/PixiCaseReel'
import {
  getDopplerPhaseClasses,
  parseCaseDrop,
  SkinInspectModal,
  type InventoryRarityBucket,
  type ParsedDropInfo,
} from '../ui/SkinInspectModal'

function InventorySkinImg({
  src,
  alt,
  color,
  isSticker = false,
  className = 'max-h-[78px] max-w-[88%]',
  fallbackClassName = 'h-14 w-28',
}: {
  src?: string
  alt: string
  color: string
  isSticker?: boolean
  className?: string
  fallbackClassName?: string
}) {
  const primaryUrl = resolveCaseImageUrl(src)
  const [stage, setStage] = useState<'primary' | 'direct' | 'fallback'>(
    primaryUrl ? 'primary' : 'fallback',
  )

  useEffect(() => {
    setStage(primaryUrl ? 'primary' : 'fallback')
  }, [primaryUrl])

  const activeSrc =
    stage === 'primary'
      ? primaryUrl
      : stage === 'direct' && src && /^https?:\/\//i.test(src)
        ? src
        : null

  if (!activeSrc || stage === 'fallback') {
    if (isSticker) {
      return (
        <svg
          viewBox="0 0 96 96"
          fill="none"
          aria-hidden="true"
          className={fallbackClassName}
          style={{ filter: `drop-shadow(0 0 14px ${color}66)` }}
        >
          <path
            d="M48 10 L78 24 L84 56 L62 84 L34 84 L12 56 L18 24 Z"
            fill={color}
            fillOpacity="0.18"
            stroke={color}
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <path
            d="M48 26 L55 41 L71 43 L59 54 L62 70 L48 62 L34 70 L37 54 L25 43 L41 41 Z"
            fill={color}
            fillOpacity="0.45"
          />
        </svg>
      )
    }

    return (
      <svg
        viewBox="0 0 160 72"
        fill="none"
        aria-hidden="true"
        className={fallbackClassName}
        style={{ filter: `drop-shadow(0 0 14px ${color}66)` }}
      >
        <path
          d="M12 40 L28 32 L72 32 L84 22 L124 22 L130 28 L150 28 L150 34 L128 34 L122 40 L98 40 L94 56 L80 56 L84 40 L64 40 L58 51 L48 51 L51 40 L34 40 L20 52 L10 48 Z"
          fill={color}
          fillOpacity="0.22"
          stroke={color}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <rect x="86" y="16" width="22" height="5" rx="2" fill={color} fillOpacity="0.55" />
      </svg>
    )
  }

  return (
    <img
      src={activeSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => {
        if (stage === 'primary' && src && primaryUrl !== src && /^https?:\/\//i.test(src)) {
          setStage('direct')
        } else {
          setStage('fallback')
        }
      }}
      className={`select-none object-contain ${className}`}
      style={{
        filter: `drop-shadow(0 10px 18px rgba(0,0,0,0.62)) drop-shadow(0 0 16px ${color}45)`,
      }}
    />
  )
}

type TypeFilter = 'all' | 'weapons' | 'knives' | 'gloves' | 'stickers' | 'locked' | 'favorites'
type RarityFilter =
  | 'all'
  | 'rare'
  | 'covert'
  | 'classified'
  | 'restricted'
  | 'milSpec'
  | 'industrialConsumer'
  | 'stickers'
type SortOption = 'value-desc' | 'value-asc' | 'float-asc' | 'rarity-desc' | 'newest'

interface EnrichedDrop {
  drop: CaseDrop
  info: ParsedDropInfo
}

interface BulkBanner {
  id: number
  text: string
  tone: 'success' | 'info'
}

const RARITY_SEGMENTS: ReadonlyArray<{
  key: InventoryRarityBucket
  label: string
  color: string
}> = [
  { key: 'consumer', label: 'Consumer', color: '#b0c3d9' },
  { key: 'industrial', label: 'Industrial', color: '#5e98d9' },
  { key: 'milSpec', label: 'Mil-Spec', color: '#4b69ff' },
  { key: 'restricted', label: 'Restricted', color: '#8847ff' },
  { key: 'classified', label: 'Classified', color: '#d32ce6' },
  { key: 'covert', label: 'Covert', color: '#eb4b4b' },
  { key: 'rare', label: '★ Rare', color: '#e4ae39' },
  { key: 'sticker', label: 'Stickers', color: '#38bdf8' },
]

const MINI_FLOAT_BANDS = [
  { width: '7%', color: '#22c55e' },
  { width: '8%', color: '#38bdf8' },
  { width: '23%', color: '#a855f7' },
  { width: '7%', color: '#f59e0b' },
  { width: '55%', color: '#ef4444' },
] as const

export default function InventoryPage() {
  const navigate = useNavigate()
  const caseInventory = useWalletStore((s) => s.caseInventory)
  const casesOpenedCount = useWalletStore((s) => s.casesOpenedCount)
  const totalCaseSpentGc = useWalletStore((s) => s.totalCaseSpentGc)
  const totalCaseReturnGc = useWalletStore((s) => s.totalCaseReturnGc)
  const bestPullDrop = useWalletStore((s) => s.bestPullDrop)
  const bulkSellDrops = useWalletStore((s) => s.bulkSellDrops)
  const toggleDropLock = useWalletStore((s) => s.toggleDropLock)
  const toggleDropFavorite = useWalletStore((s) => s.toggleDropFavorite)

  const [searchQuery, setSearchQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [rarityFilter, setRarityFilter] = useState<RarityFilter>('all')
  const [sortBy, setSortBy] = useState<SortOption>('value-desc')
  const [inspectedDrop, setInspectedDrop] = useState<CaseDrop | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [confirmSellAll, setConfirmSellAll] = useState(false)
  const [banner, setBanner] = useState<BulkBanner | null>(null)

  const showBanner = (text: string, tone: 'success' | 'info' = 'success') => {
    setBanner({ id: Date.now(), text, tone })
  }

  useEffect(() => {
    if (!banner) return undefined
    const timer = window.setTimeout(() => setBanner(null), 4600)
    return () => window.clearTimeout(timer)
  }, [banner])

  useEffect(() => {
    if (!confirmSellAll) return undefined
    const timer = window.setTimeout(() => setConfirmSellAll(false), 5000)
    return () => window.clearTimeout(timer)
  }, [confirmSellAll])

  const enrichedInventory = useMemo<EnrichedDrop[]>(
    () => caseInventory.map((drop) => ({ drop, info: parseCaseDrop(drop) })),
    [caseInventory],
  )

  // Prune stale selections whenever inventory shrinks or items become locked
  useEffect(() => {
    if (selectedIds.size === 0) return
    const validUnlocked = new Set(
      enrichedInventory.filter((e) => !e.info.locked).map((e) => e.drop.id),
    )
    let changed = false
    const next = new Set<string>()
    for (const id of selectedIds) {
      if (validUnlocked.has(id)) {
        next.add(id)
      } else {
        changed = true
      }
    }
    if (changed) setSelectedIds(next)
  }, [enrichedInventory, selectedIds])

  // KPI & Analytics Aggregations
  const analytics = useMemo(() => {
    let totalStashValue = 0
    let lockedCount = 0
    let knivesAndGlovesCount = 0
    let covertCount = 0
    let highestInStash: EnrichedDrop | null = null

    const bucketCounts: Record<InventoryRarityBucket, number> = {
      consumer: 0,
      industrial: 0,
      milSpec: 0,
      restricted: 0,
      classified: 0,
      covert: 0,
      rare: 0,
      sticker: 0,
    }

    const typeCounts: Record<TypeFilter, number> = {
      all: enrichedInventory.length,
      weapons: 0,
      knives: 0,
      gloves: 0,
      stickers: 0,
      locked: 0,
      favorites: 0,
    }

    for (const entry of enrichedInventory) {
      const { info } = entry
      totalStashValue += info.valueGc
      bucketCounts[info.rarityBucket] += 1

      if (info.locked) {
        lockedCount += 1
        typeCounts.locked += 1
      }
      if (info.favorite) typeCounts.favorites += 1

      if (info.isSticker) {
        typeCounts.stickers += 1
      } else if (info.isKnife) {
        typeCounts.knives += 1
        knivesAndGlovesCount += 1
      } else if (info.isGlove) {
        typeCounts.gloves += 1
        knivesAndGlovesCount += 1
      } else {
        typeCounts.weapons += 1
      }

      if (info.rarityBucket === 'covert') covertCount += 1
      if (!highestInStash || info.valueGc > highestInStash.info.valueGc) {
        highestInStash = entry
      }
    }

    const netPnl = round2(totalCaseReturnGc - totalCaseSpentGc)
    const avgReturnPerOpen =
      casesOpenedCount > 0 ? round2(totalCaseReturnGc / casesOpenedCount) : 0

    return {
      totalStashValue: round2(totalStashValue),
      lockedCount,
      knivesAndGlovesCount,
      covertCount,
      netPnl,
      avgReturnPerOpen,
      bucketCounts,
      typeCounts,
      bestPullEntry: bestPullDrop
        ? { drop: bestPullDrop, info: parseCaseDrop(bestPullDrop) }
        : highestInStash,
    }
  }, [
    enrichedInventory,
    casesOpenedCount,
    totalCaseReturnGc,
    totalCaseSpentGc,
    bestPullDrop,
  ])

  // Smart Bulk Cleanup Previews (all strictly respect `locked === true`)
  const bulkTargets = useMemo(() => {
    const milSpec = enrichedInventory.filter(
      (e) => !e.info.locked && e.info.rarityBucket === 'milSpec',
    )
    const belowFive = enrichedInventory.filter(
      (e) => !e.info.locked && e.info.valueGc < 5,
    )
    const allUnlocked = enrichedInventory.filter((e) => !e.info.locked)

    // Duplicates: group by canonical skin name, keep lowest float copy (preferring locked/favorite on ties)
    const groups = new Map<string, EnrichedDrop[]>()
    for (const entry of enrichedInventory) {
      const key = entry.info.baseName.toLowerCase()
      const list = groups.get(key)
      if (list) list.push(entry)
      else groups.set(key, [entry])
    }

    const duplicates: EnrichedDrop[] = []
    for (const list of groups.values()) {
      if (list.length <= 1) continue
      const ordered = [...list].sort((a, b) => {
        const floatA = a.info.floatValue ?? 1.5
        const floatB = b.info.floatValue ?? 1.5
        if (floatA !== floatB) return floatA - floatB
        if (a.info.locked !== b.info.locked) return a.info.locked ? -1 : 1
        if (a.info.favorite !== b.info.favorite) return a.info.favorite ? -1 : 1
        return b.info.valueGc - a.info.valueGc
      })
      for (let i = 1; i < ordered.length; i += 1) {
        if (!ordered[i].info.locked) duplicates.push(ordered[i])
      }
    }

    const selected = enrichedInventory.filter(
      (e) => !e.info.locked && selectedIds.has(e.drop.id),
    )

    const summarize = (list: EnrichedDrop[]) => ({
      ids: list.map((e) => e.drop.id),
      count: list.length,
      totalGc: round2(list.reduce((sum, e) => sum + e.info.valueGc, 0)),
    })

    return {
      milSpec: summarize(milSpec),
      belowFive: summarize(belowFive),
      duplicates: summarize(duplicates),
      allUnlocked: summarize(allUnlocked),
      selected: summarize(selected),
    }
  }, [enrichedInventory, selectedIds])

  // Filtered & Sorted Grid Items
  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()

    const matches = enrichedInventory.filter(({ drop, info }) => {
      if (typeFilter === 'weapons' && (info.isSticker || info.isKnife || info.isGlove)) {
        return false
      }
      if (typeFilter === 'knives' && !info.isKnife) return false
      if (typeFilter === 'gloves' && !info.isGlove) return false
      if (typeFilter === 'stickers' && !info.isSticker) return false
      if (typeFilter === 'locked' && !info.locked) return false
      if (typeFilter === 'favorites' && !info.favorite) return false

      if (rarityFilter !== 'all') {
        if (rarityFilter === 'industrialConsumer') {
          if (info.rarityBucket !== 'industrial' && info.rarityBucket !== 'consumer') {
            return false
          }
        } else if (rarityFilter === 'stickers') {
          if (info.rarityBucket !== 'sticker') return false
        } else if (info.rarityBucket !== rarityFilter) {
          return false
        }
      }

      if (query) {
        const haystack = [
          info.baseName,
          info.displayName,
          info.weapon,
          info.finish,
          info.phase ?? '',
          info.patternTag ?? '',
          info.originLabel,
          drop.caseId,
          info.rarity,
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(query)) return false
      }

      return true
    })

    return [...matches].sort((a, b) => {
      switch (sortBy) {
        case 'value-desc':
          return b.info.valueGc - a.info.valueGc || b.drop.createdAt - a.drop.createdAt
        case 'value-asc':
          return a.info.valueGc - b.info.valueGc || b.drop.createdAt - a.drop.createdAt
        case 'float-asc': {
          const fa = a.info.floatValue ?? 9
          const fb = b.info.floatValue ?? 9
          return fa - fb || b.info.valueGc - a.info.valueGc
        }
        case 'rarity-desc':
          return b.info.rarityRank - a.info.rarityRank || b.info.valueGc - a.info.valueGc
        case 'newest':
          return b.drop.createdAt - a.drop.createdAt
      }
    })
  }, [enrichedInventory, typeFilter, rarityFilter, searchQuery, sortBy])

  const executeBulkSell = (ids: string[], label: string) => {
    if (ids.length === 0) return
    const result = bulkSellDrops(ids)
    if (result.soldCount > 0) {
      playSound('cashout')
      triggerHaptic('cashout')
      showBanner(
        `Sold ${result.soldCount} ${label} item${result.soldCount === 1 ? '' : 's'} for +${formatCredits(result.totalGc)}`,
        'success',
      )
      setConfirmSellAll(false)
    } else {
      showBanner('No unlocked items eligible to sell.', 'info')
    }
  }

  const toggleSelectId = (id: string, isLocked: boolean) => {
    if (isLocked) {
      showBanner('Locked items are protected from bulk selling. Unlock first to select.', 'info')
      return
    }
    playSound('click')
    triggerHaptic('tap')
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAllVisibleUnlocked = () => {
    playSound('click')
    const next = new Set(selectedIds)
    for (const item of filteredItems) {
      if (!item.info.locked) next.add(item.drop.id)
    }
    setSelectedIds(next)
  }

  const resetFilters = () => {
    playSound('click')
    setSearchQuery('')
    setTypeFilter('all')
    setRarityFilter('all')
  }

  const typePills: ReadonlyArray<{ id: TypeFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'weapons', label: 'Weapons' },
    { id: 'knives', label: 'Knives ★' },
    { id: 'gloves', label: 'Gloves' },
    { id: 'stickers', label: 'Stickers' },
    { id: 'locked', label: 'Locked' },
    { id: 'favorites', label: 'Favorites' },
  ]

  const rarityChips: ReadonlyArray<{ id: RarityFilter; label: string; color: string }> = [
    { id: 'all', label: 'All Rarities', color: '#00e701' },
    { id: 'rare', label: '★ Rare', color: '#e4ae39' },
    { id: 'covert', label: 'Covert', color: '#eb4b4b' },
    { id: 'classified', label: 'Classified', color: '#d32ce6' },
    { id: 'restricted', label: 'Restricted', color: '#8847ff' },
    { id: 'milSpec', label: 'Mil-Spec', color: '#4b69ff' },
    { id: 'industrialConsumer', label: 'Ind / Con', color: '#5e98d9' },
    { id: 'stickers', label: 'Stickers', color: '#38bdf8' },
  ]

  const selectedEntries = useMemo(
    () => enrichedInventory.filter((e) => selectedIds.has(e.drop.id)),
    [enrichedInventory, selectedIds],
  )
  const firstSelectedDrop = selectedEntries[0]?.drop ?? null
  const upgradeableSelectedIds = useMemo(
    () =>
      selectedEntries
        .filter((e) => !e.info.locked && !e.info.isSticker)
        .map((e) => e.drop.id),
    [selectedEntries],
  )

  const handleSendSelectedToUpgrader = () => {
    if (upgradeableSelectedIds.length === 0) {
      showBanner('Select at least one unlocked weapon/knife skin to send to Upgrader.', 'info')
      return
    }
    playSound('click')
    triggerHaptic('tap')
    navigate('/upgrader', { state: { selectedDropIds: upgradeableSelectedIds } })
  }

  const totalInventoryCount = enrichedInventory.length

  return (
    <main className="mx-auto w-full min-w-0 max-w-[1440px] space-y-3 overflow-x-clip px-2.5 py-3 text-[var(--text-primary)] sm:space-y-5 sm:px-6 sm:py-6">
      {/* Page Header */}
      <header className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-primary)]/30 bg-[var(--accent-primary)]/10 px-2.5 py-0.5 text-[10px] font-extrabold tracking-wider text-[var(--accent-primary)] uppercase sm:gap-2 sm:px-3 sm:py-1 sm:text-[11px]">
            <Package className="h-3.5 w-3.5" />
            GamPo CS2 Stash Hub
          </div>
          <h1 className="mt-1.5 text-xl font-black tracking-tight sm:mt-2 sm:text-3xl">
            CS2 Inventory &amp; Skin Vault
          </h1>
          <p className="mt-0.5 hidden text-sm text-[var(--text-secondary)] sm:block">
            Inspect floats, pattern seeds, Doppler phases, craft 4-slot stickers, and manage Buff163 GC valuations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <Link
            to="/cases"
            className="gampo-cta-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold sm:px-4 sm:py-2"
          >
            <Box className="h-3.5 w-3.5" />
            Open Containers
          </Link>
          <Link
            to="/cases?tab=trade"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-violet-400/50 hover:bg-[var(--bg-surface)] sm:px-3.5 sm:py-2"
          >
            <Repeat className="h-3.5 w-3.5 text-violet-300" />
            Trade-Up
          </Link>
          <Link
            to="/upgrader"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface)] sm:px-3.5 sm:py-2"
          >
            <ArrowUpRight className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            Upgrader
          </Link>
        </div>
      </header>

      {/* Stash Analytics Header: 5 KPI Cards (compact 2-col on < sm phones) */}
      <section aria-label="Stash analytics" className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-5">
        {/* 1. Total Stash Value */}
        <div className="gampo-glass flex min-w-0 flex-col justify-between rounded-xl border border-[var(--border)] p-2.5 sm:p-4">
          <div className="flex items-center justify-between text-[10px] font-bold tracking-wider text-[var(--text-muted)] uppercase sm:text-[11px]">
            <span className="truncate">Total Stash</span>
            <Coins className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)] sm:h-4 sm:w-4" />
          </div>
          <div className="mt-1.5 truncate text-lg font-black text-[var(--accent-primary)] tabular-nums sm:mt-2.5 sm:text-2xl">
            {formatCredits(analytics.totalStashValue)}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)] tabular-nums sm:mt-1 sm:text-xs">
            {totalInventoryCount.toLocaleString('en-US')} item{totalInventoryCount === 1 ? '' : 's'}
            {analytics.lockedCount > 0 ? ` · ${analytics.lockedCount} locked` : ''}
          </p>
        </div>

        {/* 2. Lifetime Net P&L */}
        <div className="gampo-glass flex min-w-0 flex-col justify-between rounded-xl border border-[var(--border)] p-2.5 sm:p-4">
          <div className="flex items-center justify-between text-[10px] font-bold tracking-wider text-[var(--text-muted)] uppercase sm:text-[11px]">
            <span className="truncate">Net P&amp;L</span>
            {analytics.netPnl >= 0 ? (
              <TrendingUp className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)] sm:h-4 sm:w-4" />
            ) : (
              <TrendingDown className="h-3.5 w-3.5 shrink-0 text-[var(--accent-danger)] sm:h-4 sm:w-4" />
            )}
          </div>
          <div
            className={`mt-1.5 truncate text-lg font-black tabular-nums sm:mt-2.5 sm:text-2xl ${
              analytics.netPnl >= 0 ? 'text-[var(--accent-primary)]' : 'text-[var(--accent-danger)]'
            }`}
          >
            {analytics.netPnl >= 0 ? '+' : ''}
            {formatCredits(analytics.netPnl)}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)] tabular-nums sm:mt-1 sm:text-xs">
            Ret {formatCredits(totalCaseReturnGc)} · Spent {formatCredits(totalCaseSpentGc)}
          </p>
        </div>

        {/* 3. Containers Opened */}
        <div className="gampo-glass hidden min-w-0 flex-col justify-between rounded-xl border border-[var(--border)] p-2.5 sm:flex sm:p-4">
          <div className="flex items-center justify-between text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
            <span>Containers Opened</span>
            <Box className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2.5 text-2xl font-black text-[var(--text-primary)] tabular-nums">
            {casesOpenedCount.toLocaleString('en-US')}
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
            Avg return {formatCredits(analytics.avgReturnPerOpen)} / open
          </p>
        </div>

        {/* 4. Rare Pulls */}
        <div className="gampo-glass hidden min-w-0 flex-col justify-between rounded-xl border border-[var(--border)] p-4 sm:flex">
          <div className="flex items-center justify-between text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
            <span>Rare Pulls</span>
            <Sparkles className="h-4 w-4 text-[#e4ae39]" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-3 tabular-nums">
            <div>
              <span className="text-2xl font-black text-[#e4ae39]">
                {analytics.knivesAndGlovesCount}
              </span>
              <span className="ml-1 text-xs font-bold text-[#e4ae39]/90">★ Gold</span>
            </div>
            <span className="text-[var(--border)]">/</span>
            <div>
              <span className="text-xl font-black text-[#eb4b4b]">
                {analytics.covertCount}
              </span>
              <span className="ml-1 text-xs font-bold text-[#eb4b4b]/90">Covert</span>
            </div>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Knives, Gloves &amp; Red Coverts in stash
          </p>
        </div>

        {/* 5. Best Pull Ever */}
        {analytics.bestPullEntry ? (
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setInspectedDrop(analytics.bestPullEntry!.drop)
            }}
            className="gampo-glass group relative col-span-2 flex min-w-0 flex-col justify-between overflow-hidden rounded-xl border border-[#e4ae39]/40 p-3 text-left transition hover:border-[#e4ae39] hover:shadow-[0_0_24px_rgba(228,174,57,0.2)] sm:col-span-2 sm:p-4 lg:col-span-1"
            style={{
              background: `radial-gradient(ellipse at 85% 20%, ${analytics.bestPullEntry.info.color}28, transparent 65%), linear-gradient(180deg, #171e28 0%, #151b23 100%)`,
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold tracking-wider text-[#e4ae39] uppercase">
              <span className="inline-flex items-center gap-1">
                <Trophy className="h-3.5 w-3.5" />
                Best Pull Ever
              </span>
              <span className="text-[10px] font-semibold text-[var(--text-muted)] group-hover:text-[var(--text-primary)]">
                Inspect →
              </span>
            </div>

            <div className="mt-2 flex items-center gap-2.5">
              <div className="flex h-12 w-14 shrink-0 items-center justify-center rounded-lg bg-black/35 p-1">
                <InventorySkinImg
                  src={analytics.bestPullEntry.info.image}
                  alt={analytics.bestPullEntry.info.displayName}
                  color={analytics.bestPullEntry.info.color}
                  isSticker={analytics.bestPullEntry.info.isSticker}
                  className="max-h-11 max-w-full"
                  fallbackClassName="h-9 w-12"
                />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-extrabold text-[var(--text-primary)]">
                  {analytics.bestPullEntry.info.baseName}
                </p>
                <div className="mt-1 flex items-center gap-1.5">
                  {analytics.bestPullEntry.info.wearInfo && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[9px] font-black uppercase"
                      style={{
                        backgroundColor: `${analytics.bestPullEntry.info.wearInfo.badgeColor}25`,
                        color: analytics.bestPullEntry.info.wearInfo.badgeColor,
                      }}
                    >
                      {analytics.bestPullEntry.info.wearInfo.wearShort}
                    </span>
                  )}
                  <span className="text-sm font-black text-[var(--accent-primary)] tabular-nums">
                    {formatCredits(analytics.bestPullEntry.info.valueGc)}
                  </span>
                </div>
              </div>
            </div>
          </button>
        ) : (
          <div className="gampo-glass hidden flex-col justify-between rounded-xl border border-[var(--border)] p-4 sm:flex">
            <div className="flex items-center justify-between text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              <span>Best Pull Ever</span>
              <Trophy className="h-4 w-4 text-[var(--text-muted)]" />
            </div>
            <div className="mt-2.5 text-sm font-bold text-[var(--text-secondary)]">
              No drops recorded yet
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Open a CS2 container to crown your top pull
            </p>
          </div>
        )}
      </section>

      {/* Animated Color-Coded Rarity Distribution Bar */}
      <section className="gampo-glass rounded-xl border border-[var(--border)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold tracking-wider text-[var(--text-secondary)] uppercase">
            Stash Rarity Distribution
          </span>
          <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
            {totalInventoryCount} total items
          </span>
        </div>

        <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full border border-white/10 bg-[var(--bg-canvas)]">
          {totalInventoryCount > 0 ? (
            RARITY_SEGMENTS.map((seg) => {
              const count = analytics.bucketCounts[seg.key]
              if (count <= 0) return null
              const pct = (count / totalInventoryCount) * 100
              return (
                <div
                  key={seg.key}
                  style={{
                    width: `${pct}%`,
                    backgroundColor: seg.color,
                    boxShadow: `inset 0 1px 0 rgba(255,255,255,0.28)`,
                  }}
                  title={`${seg.label}: ${count} (${pct.toFixed(1)}%)`}
                  className="h-full transition-all duration-500 ease-out"
                />
              )
            })
          ) : (
            <div className="h-full w-full bg-[var(--bg-surface)]/50" />
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {RARITY_SEGMENTS.map((seg) => {
            const count = analytics.bucketCounts[seg.key]
            const pct = totalInventoryCount > 0 ? (count / totalInventoryCount) * 100 : 0
            return (
              <div
                key={seg.key}
                className={`inline-flex items-center gap-1.5 text-[11px] tabular-nums ${
                  count > 0 ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)] opacity-60'
                }`}
              >
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="font-semibold">{seg.label}</span>
                <span className="font-mono font-bold">{count}</span>
                {count > 0 && (
                  <span className="text-[10px] text-[var(--text-muted)]">
                    ({pct.toFixed(0)}%)
                  </span>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* Filter, Search & Sort Toolbar (compact Search + Rarity chips on < md phones) */}
      <section className="gampo-glass space-y-2.5 rounded-xl border border-[var(--border)] p-2.5 sm:space-y-3 sm:p-4">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-3">
          {/* Search Input */}
          <label className="relative flex min-w-0 flex-1 items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search skin, weapon, Doppler, Blue Gem…"
              className="w-full min-w-0 rounded-xl border border-[var(--border)] bg-[var(--bg-input)] py-2 pl-9 pr-9 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>

          {/* Rarity Filter Select (md+) + Sort Dropdown */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <label className="hidden items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs md:inline-flex">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <select
                aria-label="Filter by rarity"
                value={rarityFilter}
                onChange={(event) => setRarityFilter(event.target.value as RarityFilter)}
                className="bg-transparent text-xs font-semibold text-[var(--text-primary)] focus:outline-none"
              >
                <option value="all" className="bg-[#151b23]">All Rarities</option>
                <option value="rare" className="bg-[#151b23]">★ Rare / Contraband</option>
                <option value="covert" className="bg-[#151b23]">Covert</option>
                <option value="classified" className="bg-[#151b23]">Classified</option>
                <option value="restricted" className="bg-[#151b23]">Restricted</option>
                <option value="milSpec" className="bg-[#151b23]">Mil-Spec</option>
                <option value="industrialConsumer" className="bg-[#151b23]">Industrial / Consumer</option>
                <option value="stickers" className="bg-[#151b23]">Stickers</option>
              </select>
            </label>

            {/* Sort Dropdown */}
            <label className="inline-flex min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-2 text-xs sm:flex-initial sm:gap-2 sm:px-3">
              <span className="shrink-0 text-[11px] font-semibold text-[var(--text-muted)]">Sort:</span>
              <select
                aria-label="Sort inventory"
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value as SortOption)}
                className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-[var(--text-primary)] focus:outline-none"
              >
                <option value="value-desc" className="bg-[#151b23]">Value (High → Low)</option>
                <option value="value-asc" className="bg-[#151b23]">Value (Low → High)</option>
                <option value="float-asc" className="bg-[#151b23]">Float (Lowest First)</option>
                <option value="rarity-desc" className="bg-[#151b23]">Rarity (Highest First)</option>
                <option value="newest" className="bg-[#151b23]">Newest First</option>
              </select>
            </label>

            {/* Quick Mobile Select Mode Toggle right beside Sort */}
            <button
              type="button"
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setSelectMode((prev) => {
                  if (prev) setSelectedIds(new Set())
                  return !prev
                })
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-extrabold transition md:hidden ${
                selectMode
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/16 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
            >
              {selectMode ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
              <span>{selectMode ? `Done (${selectedIds.size})` : 'Select'}</span>
            </button>
          </div>
        </div>

        {/* Compact Top Rarity Filter Chips (1-tap horizontal strip on < md phones) */}
        <div
          aria-label="Filter by rarity chips"
          className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:hidden"
        >
          {rarityChips.map((chip) => {
            const active = rarityFilter === chip.id
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setRarityFilter(chip.id)
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition ${
                  active
                    ? 'border-[var(--accent-primary)]/80 bg-[var(--accent-primary)]/16 text-white'
                    : 'border-[var(--border)] bg-[var(--bg-surface)]/80 text-[var(--text-secondary)]'
                }`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: chip.color }}
                />
                <span>{chip.label}</span>
              </button>
            )
          })}
        </div>

        {/* Type Filter Pills */}
        <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible">
          {typePills.map((pill) => {
            const active = typeFilter === pill.id
            const count = analytics.typeCounts[pill.id]
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setTypeFilter(pill.id)
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-bold transition sm:px-3 sm:py-1.5 sm:text-xs ${
                  active
                    ? 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)]/16 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-surface)]/70 text-[var(--text-secondary)] hover:border-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                    active
                      ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                      : 'bg-black/30 text-[var(--text-muted)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {/* Smart Bulk Cleanup Bar */}
      <section className="gampo-glass space-y-2 rounded-xl border border-[var(--border)] p-2.5 sm:space-y-2.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-extrabold tracking-wider text-[var(--text-secondary)] uppercase">
              Smart Bulk Cleanup
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">
              <Lock className="h-3 w-3" />
              Locked items always protected
            </span>
          </div>

          <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
            Showing {filteredItems.length} of {totalInventoryCount}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Sell All Mil-Spec */}
          <button
            type="button"
            disabled={bulkTargets.milSpec.count === 0}
            onClick={() => executeBulkSell(bulkTargets.milSpec.ids, 'Mil-Spec')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#4b69ff]/45 bg-[#4b69ff]/12 px-3 py-2 text-xs font-bold text-[#9db1ff] transition hover:bg-[#4b69ff]/22 disabled:cursor-not-allowed disabled:opacity-40 tabular-nums"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Sell All Mil-Spec
            <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px]">
              {bulkTargets.milSpec.count} · {formatCredits(bulkTargets.milSpec.totalGc)}
            </span>
          </button>

          {/* Sell Below 5 GC */}
          <button
            type="button"
            disabled={bulkTargets.belowFive.count === 0}
            onClick={() => executeBulkSell(bulkTargets.belowFive.ids, 'sub-5 GC')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40 tabular-nums"
          >
            <Coins className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            Sell Below 5 GC
            <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent-primary)]">
              {bulkTargets.belowFive.count} · {formatCredits(bulkTargets.belowFive.totalGc)}
            </span>
          </button>

          {/* Sell Duplicates (keeps lowest float) */}
          <button
            type="button"
            disabled={bulkTargets.duplicates.count === 0}
            title="Keeps the lowest-float copy of each skin and sells unlocked duplicates"
            onClick={() => executeBulkSell(bulkTargets.duplicates.ids, 'duplicate')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/40 bg-violet-500/12 px-3 py-2 text-xs font-bold text-violet-200 transition hover:bg-violet-500/22 disabled:cursor-not-allowed disabled:opacity-40 tabular-nums"
          >
            <Copy className="h-3.5 w-3.5" />
            Sell Duplicates
            <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px]">
              {bulkTargets.duplicates.count} · {formatCredits(bulkTargets.duplicates.totalGc)}
            </span>
          </button>

          {/* Sell All Unlocked (2-click safety confirm) */}
          {!confirmSellAll ? (
            <button
              type="button"
              disabled={bulkTargets.allUnlocked.count === 0}
              onClick={() => {
                playSound('click')
                setConfirmSellAll(true)
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/12 px-3 py-2 text-xs font-bold text-[#ff9b93] transition hover:bg-[var(--accent-danger)]/22 disabled:cursor-not-allowed disabled:opacity-40 tabular-nums"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Sell All Unlocked
              <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px]">
                {bulkTargets.allUnlocked.count} · {formatCredits(bulkTargets.allUnlocked.totalGc)}
              </span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-danger)] bg-[var(--accent-danger)]/20 p-1">
              <button
                type="button"
                onClick={() => executeBulkSell(bulkTargets.allUnlocked.ids, 'unlocked')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-danger)] px-3 py-1.5 text-xs font-black text-white transition hover:brightness-110 tabular-nums"
              >
                <Check className="h-3.5 w-3.5" />
                Confirm Sell {bulkTargets.allUnlocked.count} · {formatCredits(bulkTargets.allUnlocked.totalGc)}
              </button>
              <button
                type="button"
                onClick={() => setConfirmSellAll(false)}
                className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--text-secondary)] hover:text-white"
              >
                Cancel
              </button>
            </div>
          )}

          {/* Divider + Multi-Select Mode Controls */}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setSelectMode((prev) => {
                  if (prev) setSelectedIds(new Set())
                  return !prev
                })
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                selectMode
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/16 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {selectMode ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
              Multi-Select
            </button>

            {selectMode && (
              <>
                <button
                  type="button"
                  onClick={selectAllVisibleUnlocked}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Select Visible
                </button>
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs font-bold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  disabled={bulkTargets.selected.count === 0}
                  onClick={() => {
                    executeBulkSell(bulkTargets.selected.ids, 'selected')
                    setSelectedIds(new Set())
                  }}
                  className="gampo-cta-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold tabular-nums"
                >
                  <Coins className="h-3.5 w-3.5" />
                  Sell Selected ({bulkTargets.selected.count} · {formatCredits(bulkTargets.selected.totalGc)})
                </button>
              </>
            )}
          </div>
        </div>

        {/* Summary Toast / Banner (floating out-of-flow so selling items never shifts the inventory grid) */}
        {banner && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed bottom-20 left-1/2 z-50 flex w-[min(460px,calc(100vw-2rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs font-bold shadow-2xl backdrop-blur-md md:bottom-6 ${
              banner.tone === 'success'
                ? 'border-[var(--accent-primary)]/55 bg-[#071f11]/95 text-[var(--accent-primary)]'
                : 'border-amber-400/50 bg-[#231807]/95 text-amber-200'
            }`}
          >
            <span className="flex items-center gap-2">
              <Check className="h-4 w-4 shrink-0" />
              {banner.text}
            </span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 opacity-80 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* Responsive CS2 Inventory Grid or Empty State */}
      {totalInventoryCount === 0 ? (
        <section className="gampo-glass flex flex-col items-center justify-center rounded-2xl border border-[var(--border)] px-6 py-16 text-center">
          <div className="grid h-16 w-16 place-items-center rounded-2xl border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)] shadow-[0_0_28px_rgba(0,231,1,0.16)]">
            <Package className="h-8 w-8" />
          </div>
          <h2 className="mt-4 text-xl font-black text-[var(--text-primary)]">
            Your CS2 Stash is Empty
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-[var(--text-secondary)]">
            Unbox official CS2 Weapon Cases, Souvenir Packages, Collections, or Sticker Capsules to populate your vault with inspectable skins and crafts.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/cases"
              className="gampo-cta-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-extrabold"
            >
              <Box className="h-4 w-4" />
              Open Containers
            </Link>
            <Link
              to="/cases?cat=capsules"
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-bold text-[var(--text-primary)] transition hover:border-sky-400/50 hover:bg-[var(--bg-surface-hover)]"
            >
              <Sparkles className="h-4 w-4 text-sky-400" />
              Open Sticker Capsules
            </Link>
          </div>
        </section>
      ) : filteredItems.length === 0 ? (
        <section className="gampo-glass flex flex-col items-center justify-center rounded-2xl border border-[var(--border)] px-6 py-14 text-center">
          <Search className="h-10 w-10 text-[var(--text-muted)]" />
          <h2 className="mt-3 text-lg font-extrabold text-[var(--text-primary)]">
            No items match your active filters
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Try clearing your search query or switching rarity/type filters.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 rounded-xl border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/14 px-4 py-2 text-xs font-extrabold text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)]/22"
          >
            Reset Filters
          </button>
        </section>
      ) : (
        <section
          aria-label="CS2 inventory items"
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 xl:grid-cols-5"
        >
          {filteredItems.map(({ drop, info }) => {
            const isSelected = selectedIds.has(drop.id)
            const floatPct =
              info.floatValue !== null
                ? Math.min(100, Math.max(0, info.floatValue * 100))
                : null

            return (
              <article
                key={drop.id}
                onClick={() => {
                  if (selectMode) {
                    toggleSelectId(drop.id, info.locked)
                  } else {
                    playSound('click')
                    setInspectedDrop(drop)
                  }
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    if (selectMode) {
                      toggleSelectId(drop.id, info.locked)
                    } else {
                      playSound('click')
                      setInspectedDrop(drop)
                    }
                  }
                }}
                className={`group relative flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border bg-[#111720] transition-all duration-200 hover:-translate-y-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  isSelected
                    ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/55 shadow-[0_0_24px_rgba(0,231,1,0.2)]'
                    : 'border-[var(--border)] hover:border-white/25 hover:shadow-[0_14px_28px_rgba(0,0,0,0.5)]'
                }`}
              >
                {/* Top Rarity Accent Bar */}
                <div
                  className="h-[3px] w-full shrink-0"
                  style={{
                    backgroundColor: info.color,
                    boxShadow: `0 0 10px ${info.color}99`,
                  }}
                />

                {/* Visual Stage */}
                <div
                  className="relative flex h-36 w-full flex-col justify-between p-2.5"
                  style={{
                    background: `radial-gradient(ellipse 72% 65% at 50% 45%, ${info.color}30 0%, ${info.color}0a 54%, transparent 80%), linear-gradient(180deg, #16202c 0%, #10161f 100%)`,
                  }}
                >
                  {/* Top Left Chips: Wear / StatTrak / Souvenir / Select checkbox */}
                  <div className="relative z-10 flex items-start justify-between gap-1">
                    <div className="flex flex-wrap items-center gap-1">
                      {selectMode && (
                        <span
                          className={`grid h-5 w-5 place-items-center rounded border ${
                            info.locked
                              ? 'border-amber-400/40 bg-black/60 text-amber-300'
                              : isSelected
                                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                                : 'border-white/30 bg-black/55 text-transparent'
                          }`}
                        >
                          {info.locked ? (
                            <Lock className="h-3 w-3" />
                          ) : (
                            <Check className="h-3.5 w-3.5 stroke-[3]" />
                          )}
                        </span>
                      )}

                      {info.wearInfo && (
                        <span
                          className="rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide"
                          style={{
                            backgroundColor: `${info.wearInfo.badgeColor}24`,
                            color: info.wearInfo.badgeColor,
                            border: `1px solid ${info.wearInfo.badgeColor}50`,
                          }}
                        >
                          {info.wearInfo.wearShort}
                        </span>
                      )}

                      {info.isStatTrak && (
                        <span className="rounded border border-orange-500/60 bg-orange-500/20 px-1.5 py-0.5 text-[9px] font-black text-orange-300">
                          ST™
                        </span>
                      )}

                      {info.isSouvenir && (
                        <span className="rounded border border-amber-400/60 bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-black text-amber-200">
                          SV
                        </span>
                      )}
                    </div>

                    {/* Top Right Quick Actions: Lock / Star / Inspect */}
                    <div className="flex items-center gap-1">
                      {selectMode && (
                        <button
                          type="button"
                          aria-label={`Inspect ${info.displayName}`}
                          title="Inspect item"
                          onClick={(event) => {
                            event.stopPropagation()
                            playSound('click')
                            setInspectedDrop(drop)
                          }}
                          className="grid h-6 w-6 place-items-center rounded-md border border-white/15 bg-black/55 text-slate-300 transition hover:border-white/40 hover:text-white"
                        >
                          <Eye className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={info.locked ? 'Unlock item' : 'Lock item'}
                        title={info.locked ? 'Locked (click to unlock)' : 'Lock to protect from bulk sell'}
                        onClick={(event) => {
                          event.stopPropagation()
                          playSound('click')
                          toggleDropLock(drop.id)
                        }}
                        className={`grid h-6 w-6 place-items-center rounded-md border transition ${
                          info.locked
                            ? 'border-amber-400/60 bg-amber-500/25 text-amber-200 opacity-100'
                            : 'border-white/15 bg-black/50 text-slate-300 opacity-0 hover:border-amber-400/50 hover:text-amber-200 group-hover:opacity-100 focus:opacity-100'
                        }`}
                      >
                        {info.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                      </button>

                      <button
                        type="button"
                        aria-label={info.favorite ? 'Unfavorite item' : 'Favorite item'}
                        title={info.favorite ? 'Favorited' : 'Add to Favorites'}
                        onClick={(event) => {
                          event.stopPropagation()
                          playSound('click')
                          toggleDropFavorite(drop.id)
                        }}
                        className={`grid h-6 w-6 place-items-center rounded-md border transition ${
                          info.favorite
                            ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/25 text-[var(--accent-gold)] opacity-100'
                            : 'border-white/15 bg-black/50 text-slate-300 opacity-0 hover:border-[var(--accent-gold)]/50 hover:text-[var(--accent-gold)] group-hover:opacity-100 focus:opacity-100'
                        }`}
                      >
                        <Star className={`h-3 w-3 ${info.favorite ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {/* Centered Artwork */}
                  <div className="pointer-events-none flex flex-1 items-center justify-center py-1">
                    <InventorySkinImg
                      src={info.image}
                      alt={info.displayName}
                      color={info.color}
                      isSticker={info.isSticker}
                      className={`${
                        info.isSticker ? 'h-20 w-20' : 'max-h-[78px] max-w-[88%]'
                      } transition-transform duration-300 group-hover:scale-105`}
                      fallbackClassName={info.isSticker ? 'h-16 w-16' : 'h-14 w-28'}
                    />
                  </div>

                  {/* Bottom Stage Overlay: Phase / Seed / Applied Sticker Dots */}
                  <div className="relative z-10 flex items-center justify-between gap-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-1">
                      {info.phase && (
                        <span
                          className={`truncate rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${getDopplerPhaseClasses(info.phase)}`}
                        >
                          {info.phase}
                        </span>
                      )}
                      {info.patternTag ? (
                        <span className="truncate rounded border border-cyan-400/50 bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-extrabold text-cyan-200">
                          {info.patternTag}
                        </span>
                      ) : info.patternSeed !== undefined && !info.isSticker ? (
                        <span className="rounded bg-black/50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-300 tabular-nums">
                          #{info.patternSeed}
                        </span>
                      ) : null}
                    </div>

                    {/* Applied Sticker Mini-Dots (up to 4) */}
                    {info.appliedStickers.length > 0 && (
                      <div
                        className="flex shrink-0 items-center gap-1 rounded-full border border-sky-400/35 bg-black/60 px-1.5 py-0.5"
                        title={`${info.appliedStickers.length} sticker${info.appliedStickers.length === 1 ? '' : 's'} applied`}
                      >
                        {info.appliedStickers.slice(0, 4).map((st, idx) => (
                          <span
                            key={`${drop.id}-st-${idx}`}
                            className="h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.8)]"
                            title={st.name}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Footer: Name, Mini Float Bar & Buff163 GC Value */}
                <div className="flex flex-1 flex-col justify-between gap-2 border-t border-[var(--border)]/70 bg-[#0e141c] p-3">
                  <div className="min-w-0">
                    {info.weapon && !info.isSticker && (
                      <p className="truncate text-[10px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                        {info.weapon}
                      </p>
                    )}
                    <h3 className="truncate text-xs font-extrabold text-[var(--text-primary)] group-hover:text-white">
                      {info.isSticker
                        ? info.baseName.replace(/^Sticker \|\s*/i, '')
                        : info.finish}
                    </h3>
                  </div>

                  {/* Mini Float Bar */}
                  {!info.isSticker && info.floatValue !== null && floatPct !== null && (
                    <div className="space-y-1">
                      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-black/60">
                        <div className="flex h-full w-full opacity-80">
                          {MINI_FLOAT_BANDS.map((b, i) => (
                            <div
                              key={i}
                              style={{ width: b.width, backgroundColor: b.color }}
                              className="h-full"
                            />
                          ))}
                        </div>
                        <div
                          className="absolute top-0 h-full w-[2.5px] -translate-x-1/2 bg-white shadow-[0_0_6px_#ffffff]"
                          style={{ left: `${floatPct.toFixed(2)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between font-mono text-[9px] text-[var(--text-muted)] tabular-nums">
                        <span>{info.floatValue.toFixed(4)}</span>
                        <span>{info.rarity}</span>
                      </div>
                    </div>
                  )}

                  {info.isSticker && (
                    <div className="font-mono text-[10px] text-sky-300/90">
                      Sticker · {info.rarity}
                    </div>
                  )}

                  {/* Price Row */}
                  <div className="flex items-center justify-between border-t border-white/5 pt-2">
                    <span className="text-sm font-black text-[var(--accent-primary)] tabular-nums">
                      {formatCredits(info.valueGc)}
                    </span>
                    <span className="text-[10px] font-bold text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]">
                      {selectMode ? (isSelected ? 'Selected' : 'Select') : 'Inspect'}
                    </span>
                  </div>
                </div>

                {/* Bottom Rarity Accent Strip */}
                <div
                  className="h-[3px] w-full shrink-0"
                  style={{ backgroundColor: info.color }}
                />
              </article>
            )
          })}
        </section>
      )}

      {/* Sticky Bottom Mobile Selection Action Bar (< md phones, clears MobileNav cleanly with 0px overflow) */}
      {totalInventoryCount > 0 && (
        <div
          data-mobile-thumb-bar="inventory-selection"
          className="sticky bottom-[60px] z-30 flex flex-col gap-1.5 rounded-2xl border border-[var(--accent-primary)]/45 bg-[#0c141d]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                if (!selectMode) {
                  setSelectMode(true)
                } else if (selectedIds.size > 0) {
                  setSelectedIds(new Set())
                } else {
                  selectAllVisibleUnlocked()
                }
              }}
              className="inline-flex min-w-0 items-center gap-1.5 font-extrabold text-[var(--text-secondary)]"
            >
              {selectMode ? (
                <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              ) : (
                <Square className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              )}
              <span className="truncate">
                {selectedIds.size > 0
                  ? `${selectedIds.size} selected · Clear`
                  : selectMode
                    ? 'Tap skins or Select Visible'
                    : 'Tap to Multi-Select'}
              </span>
            </button>
            <span className="shrink-0 font-mono text-[11px] font-black text-[var(--accent-primary)] tabular-nums">
              +{formatCredits(bulkTargets.selected.totalGc)}
            </span>
          </div>

          <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,0.75fr)_minmax(0,1fr)] gap-1.5">
            <button
              type="button"
              disabled={bulkTargets.selected.count === 0}
              onClick={() => {
                executeBulkSell(bulkTargets.selected.ids, 'selected')
                setSelectedIds(new Set())
              }}
              className="gampo-cta-primary inline-flex min-h-[40px] min-w-0 items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-black tabular-nums active:scale-[0.98]"
            >
              <Coins className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                Sell Selected (+{formatCredits(bulkTargets.selected.totalGc)})
              </span>
            </button>

            <button
              type="button"
              disabled={!firstSelectedDrop}
              onClick={() => {
                if (!firstSelectedDrop) return
                playSound('click')
                triggerHaptic('tap')
                setInspectedDrop(firstSelectedDrop)
              }}
              className="inline-flex min-h-[40px] min-w-0 items-center justify-center gap-1 rounded-xl border border-sky-400/50 bg-sky-500/15 px-2 py-1.5 text-[11px] font-extrabold text-sky-200 transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Inspect</span>
            </button>

            <button
              type="button"
              disabled={upgradeableSelectedIds.length === 0}
              onClick={handleSendSelectedToUpgrader}
              className="inline-flex min-h-[40px] min-w-0 items-center justify-center gap-1 rounded-xl border border-fuchsia-400/50 bg-fuchsia-500/15 px-2 py-1.5 text-[11px] font-extrabold text-fuchsia-200 transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Send to Upgrader</span>
            </button>
          </div>
        </div>
      )}

      {/* CS2 Item Inspector & 4-Slot Sticker Craft Modal */}
      <SkinInspectModal
        drop={inspectedDrop}
        onClose={() => setInspectedDrop(null)}
      />
    </main>
  )
}
