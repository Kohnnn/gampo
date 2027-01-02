import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Award,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Coins,
  Crown,
  Flame,
  Gamepad2,
  Gem,
  Gift,
  Infinity as InfinityIcon,
  Layers,
  LayoutGrid,
  Lock,
  Medal,
  Palette,
  Percent,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Star,
  Swords,
  Target,
  Timer,
  TrendingUp,
  Trophy,
  Vault,
  Zap,
} from 'lucide-react'
import { formatCredits, formatMultiplier, formatPct, round2 } from '../core/format'
import { playSound } from '../core/audio'
import { triggerHaptic } from '../core/haptics'
import { GAME_CATALOG } from '../core/catalog'
import { useOddsModeStore } from '../core/oddsModeStore'
import { useWalletStore } from '../core/walletStore'
import type { GameCategory } from '../core/types'
import {
  COSMETIC_CATALOG,
  GAME_MASTERY_TIERS,
  MASTERY_BADGES,
  SOLO_BOSS_CHAPTERS,
  VIP_TIERS,
  applyCosmeticsToDocument,
  computeCareerAnalytics,
  computeGameMastery,
  computeMonthlyBoostGc,
  computePendingRakeback,
  computeWeeklyBoostGc,
  evaluateAllBossChapters,
  evaluateBadgeProgress,
  evaluatePrestigeAscension,
  formatCompactGc,
  getCosmeticById,
  getCosmeticsBySlot,
  getDailyReloadRemainingMs,
  getMonthlyBoostRemainingMs,
  getPrestigePerks,
  getPrestigeTierDef,
  getUnlockedVipTiers,
  getVipProgress,
  getVipTierById,
  getWeeklyBoostRemainingMs,
  isCosmeticUnlocked,
  makeMasteryCrateId,
  useProgressionStore,
  type BossStageProgress,
  type CosmeticItemDef,
  type CosmeticSlot,
  type GameMasteryCrateStar,
  type GameMasteryEntry,
  type MasteryBadgeDef,
  type MasteryBadgeTier,
  type PrestigeCrestIcon,
  type UnlockedRelic,
  type VipTierDef,
  type VipTierGroup,
  type VipTierId,
} from '../core/progressionStore'

type VipSubTab = 'overview' | 'chapters' | 'mastery' | 'cosmetics'
type ChapterFilter = 'all' | 'ready' | 'active' | 'claimed'
type MasteryFilter = 'all' | 'claimable' | GameCategory

const MASTERY_TIER_EMBLEM: Record<
  MasteryBadgeTier,
  { ring: string; bg: string; label: string }
> = {
  bronze: {
    ring: 'border-amber-600/60 shadow-[inset_0_1px_8px_rgba(245,158,11,0.35)]',
    bg: 'from-amber-700/45 via-orange-900/40 to-[#0d1c27]',
    label: 'BRONZE',
  },
  silver: {
    ring: 'border-slate-300/60 shadow-[inset_0_1px_8px_rgba(226,232,240,0.35)]',
    bg: 'from-slate-300/35 via-slate-700/45 to-[#0d1c27]',
    label: 'SILVER',
  },
  gold: {
    ring: 'border-amber-300/70 shadow-[inset_0_1px_10px_rgba(245,196,81,0.45)]',
    bg: 'from-amber-300/40 via-yellow-800/45 to-[#0d1c27]',
    label: 'GOLD',
  },
  platinum: {
    ring: 'border-sky-300/70 shadow-[inset_0_1px_10px_rgba(56,189,248,0.45)]',
    bg: 'from-sky-300/35 via-cyan-900/45 to-[#0d1c27]',
    label: 'PLATINUM',
  },
  diamond: {
    ring: 'border-fuchsia-300/75 shadow-[inset_0_1px_12px_rgba(192,132,252,0.5)]',
    bg: 'from-fuchsia-400/40 via-purple-900/50 to-[#0d1c27]',
    label: 'DIAMOND',
  },
}

const VIP_GROUP_CONFIG: ReadonlyArray<{
  id: VipTierGroup
  title: string
  subtitle: string
  rangeLabel: string
  rakebackRange: string
  accent: string
}> = [
  {
    id: 'core',
    title: 'Core Tiers',
    subtitle: 'Bronze → Silver → Gold',
    rangeLabel: '0 – 15K GC',
    rakebackRange: '5% – 10%',
    accent: '#f5c451',
  },
  {
    id: 'platinum',
    title: 'Platinum Division',
    subtitle: 'Platinum I → Platinum III',
    rangeLabel: '75K – 500K GC',
    rakebackRange: '12% – 14%',
    accent: '#38bdf8',
  },
  {
    id: 'diamond',
    title: 'Diamond Division',
    subtitle: 'Diamond I → Diamond V',
    rangeLabel: '1M – 25M GC',
    rakebackRange: '15% – 19%',
    accent: '#c084fc',
  },
  {
    id: 'obsidian',
    title: 'Obsidian Division',
    subtitle: 'Obsidian I → Obsidian V',
    rangeLabel: '50M – 1B GC',
    rakebackRange: '20% – 24%',
    accent: '#fb7185',
  },
  {
    id: 'prestige',
    title: 'Apex Prestige ★∞',
    subtitle: 'Infinite High-Roller Stars · Every +1B GC',
    rangeLabel: '2B – ∞ GC',
    rakebackRange: '25% Uncapped',
    accent: '#fde047',
  },
]

const RELIC_TIER_STYLES: Record<
  UnlockedRelic['tier'],
  { label: string; accent: string; border: string; bg: string }
> = {
  mega: {
    label: 'MEGA RELIC',
    accent: '#ff922b',
    border: 'border-orange-400/45',
    bg: 'from-orange-500/15 to-[var(--bg-canvas)]',
  },
  super: {
    label: 'SUPER RELIC',
    accent: '#00e701',
    border: 'border-[#00e701]/45',
    bg: 'from-[#00e701]/14 to-[var(--bg-canvas)]',
  },
  epic: {
    label: 'EPIC RELIC',
    accent: '#99e9f2',
    border: 'border-cyan-300/50',
    bg: 'from-cyan-400/16 via-rose-500/10 to-[var(--bg-canvas)]',
  },
}

function PrestigeCrestGlyph({
  icon,
  color,
  className = 'h-4 w-4',
}: {
  icon: PrestigeCrestIcon
  color: string
  className?: string
}) {
  const style = { color }
  switch (icon) {
    case 'infinity':
      return <InfinityIcon className={className} style={style} />
    case 'flame':
      return <Flame className={className} style={style} />
    case 'gem':
      return <Gem className={className} style={style} />
    case 'crown':
      return <Crown className={className} style={style} />
    case 'star':
      return <Star className={className} style={style} />
    default:
      return <Shield className={className} style={style} />
  }
}

function BossChapterGlyph({ chapterNumber, color }: { chapterNumber: number; color: string }) {
  const cls = 'h-5 w-5'
  const style = { color }
  switch (chapterNumber) {
    case 1:
      return <Sparkles className={cls} style={style} />
    case 2:
      return <Target className={cls} style={style} />
    case 3:
      return <TrendingUp className={cls} style={style} />
    case 4:
      return <LayoutGrid className={cls} style={style} />
    case 5:
      return <ShieldCheck className={cls} style={style} />
    case 6:
      return <Zap className={cls} style={style} />
    case 7:
      return <Vault className={cls} style={style} />
    default:
      return <Swords className={cls} style={style} />
  }
}

function MasteryBadgeIcon({ badge }: { badge: MasteryBadgeDef }) {
  const cls = 'h-5 w-5'
  switch (badge.id) {
    case 'first-big-win':
      return <Zap className={cls} style={{ color: badge.accentHex }} />
    case 'first-mega-win':
      return <Flame className={cls} style={{ color: badge.accentHex }} />
    case 'century-club':
      return <Crown className={cls} style={{ color: badge.accentHex }} />
    case 'bonus-hunter':
      return <Layers className={cls} style={{ color: badge.accentHex }} />
    case 'slot-explorer':
      return <Sparkles className={cls} style={{ color: badge.accentHex }} />
    case 'table-strategist':
      return <LayoutGrid className={cls} style={{ color: badge.accentHex }} />
    case 'streak-champion':
      return <CalendarCheck className={cls} style={{ color: badge.accentHex }} />
    case 'relic-collector':
      return <Gem className={cls} style={{ color: badge.accentHex }} />
    default:
      return <Medal className={cls} style={{ color: badge.accentHex }} />
  }
}

function formatDurationHms(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const hrs = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function formatDurationCompact(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const days = Math.floor(totalSec / 86400)
  const hrs = Math.floor((totalSec % 86400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  if (days >= 1) {
    return `${days}d ${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`
  }
  return formatDurationHms(ms)
}

function formatBossStageCounter(stage: BossStageProgress): string {
  const clamped = Math.min(stage.current, stage.target)
  if (stage.unit === 'gc') {
    return `${formatCompactGc(clamped, false)} / ${formatCompactGc(stage.target, false)} GC`
  }
  if (stage.unit === 'mult') {
    return `${clamped.toFixed(1).replace(/\.0$/, '')}× / ${stage.target}×`
  }
  return `${Math.floor(clamped)} / ${stage.target}`
}

export default function VipPage() {
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const totalWon = useWalletStore((s) => s.totalWon)
  const balance = useWalletStore((s) => s.balance)
  const level = useWalletStore((s) => s.level)
  const history = useWalletStore((s) => s.history)
  const bestMultiplierByGame = useWalletStore((s) => s.bestMultiplierByGame)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const oddsMode = useOddsModeStore((s) => s.mode)

  const claimedRakebackWagered = useProgressionStore((s) => s.claimedRakebackWagered)
  const totalRakebackClaimedGc = useProgressionStore((s) => s.totalRakebackClaimedGc)
  const lastDailyReloadAt = useProgressionStore((s) => s.lastDailyReloadAt)
  const lastWeeklyBoostAt = useProgressionStore((s) => s.lastWeeklyBoostAt)
  const lastMonthlyBoostAt = useProgressionStore((s) => s.lastMonthlyBoostAt)
  const vaultBalanceGc = useProgressionStore((s) => s.vaultBalanceGc)
  const claimedTierBonuses = useProgressionStore((s) => s.claimedTierBonuses)
  const claimedBadges = useProgressionStore((s) => s.claimedBadges)
  const totalStreakClaims = useProgressionStore((s) => s.totalStreakClaims)
  const totalRewardsClaimedGc = useProgressionStore((s) => s.totalRewardsClaimedGc)
  const bonusVipXp = useProgressionStore((s) => s.bonusVipXp)
  const unlockedRelics = useProgressionStore((s) => s.unlockedRelics)
  const prestigeRank = useProgressionStore((s) => s.prestigeRank)
  const equippedCosmetics = useProgressionStore((s) => s.equippedCosmetics)
  const unlockedCosmeticIds = useProgressionStore((s) => s.unlockedCosmeticIds)
  const claimedMasteryIds = useProgressionStore((s) => s.claimedMasteryIds)
  const claimedBossChapterIds = useProgressionStore((s) => s.claimedBossChapterIds)

  const claimRakeback = useProgressionStore((s) => s.claimRakeback)
  const claimDailyReload = useProgressionStore((s) => s.claimDailyReload)
  const claimWeeklyBoost = useProgressionStore((s) => s.claimWeeklyBoost)
  const claimMonthlyBoost = useProgressionStore((s) => s.claimMonthlyBoost)
  const claimTierBonus = useProgressionStore((s) => s.claimTierBonus)
  const claimAllTierBonuses = useProgressionStore((s) => s.claimAllTierBonuses)
  const depositToVault = useProgressionStore((s) => s.depositToVault)
  const withdrawFromVault = useProgressionStore((s) => s.withdrawFromVault)
  const claimBadge = useProgressionStore((s) => s.claimBadge)
  const ascendPrestige = useProgressionStore((s) => s.ascendPrestige)
  const equipCosmetic = useProgressionStore((s) => s.equipCosmetic)
  const claimMasteryCrate = useProgressionStore((s) => s.claimMasteryCrate)
  const claimAllMasteryCrates = useProgressionStore((s) => s.claimAllMasteryCrates)
  const claimBossChapter = useProgressionStore((s) => s.claimBossChapter)

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [activeTab, setActiveTab] = useState<VipSubTab>('overview')
  const [vaultDrawerOpen, setVaultDrawerOpen] = useState(true)
  const [feedback, setFeedback] = useState<{ text: string; tone: 'success' | 'info' } | null>(null)
  const [lockAmountInput, setLockAmountInput] = useState('')
  const [releaseAmountInput, setReleaseAmountInput] = useState('')
  const [chapterFilter, setChapterFilter] = useState<ChapterFilter>('all')
  const [masteryQuery, setMasteryQuery] = useState('')
  const [masteryFilter, setMasteryFilter] = useState<MasteryFilter>('all')
  const [showAllCatalogGames, setShowAllCatalogGames] = useState(false)
  const [confirmAscend, setConfirmAscend] = useState(false)
  const [badgesRelicsOpen, setBadgesRelicsOpen] = useState(false)

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    applyCosmeticsToDocument(equippedCosmetics)
  }, [equippedCosmetics])

  const progress = getVipProgress(totalWagered, bonusVipXp)
  const effectiveVolume = progress.effectiveVolumeGc
  const prestigePerks = getPrestigePerks(prestigeRank)
  const prestigeEval = evaluatePrestigeAscension(effectiveVolume, level, prestigeRank)

  const rakeback = computePendingRakeback(
    totalWagered,
    claimedRakebackWagered,
    bonusVipXp,
    prestigeRank,
  )
  const effectiveRakebackPct = round2(rakeback.rate * 100)
  const weeklyBoost = computeWeeklyBoostGc(totalWagered, claimedRakebackWagered, bonusVipXp)
  const monthlyBoost = computeMonthlyBoostGc(totalWagered, bonusVipXp)

  const reloadRemainingMs = getDailyReloadRemainingMs(lastDailyReloadAt, nowMs)
  const reloadReady = reloadRemainingMs <= 0
  const weeklyRemainingMs = getWeeklyBoostRemainingMs(lastWeeklyBoostAt, nowMs)
  const weeklyReady = weeklyRemainingMs <= 0
  const monthlyRemainingMs = getMonthlyBoostRemainingMs(lastMonthlyBoostAt, nowMs)
  const monthlyReady = monthlyRemainingMs <= 0

  const unlockedTiers = useMemo(
    () => getUnlockedVipTiers(totalWagered, bonusVipXp),
    [totalWagered, bonusVipXp],
  )
  const claimedSet = useMemo(() => new Set<string>(claimedTierBonuses), [claimedTierBonuses])
  const unclaimedChests = useMemo(
    () => unlockedTiers.filter((tier) => !claimedSet.has(tier.id)),
    [unlockedTiers, claimedSet],
  )
  const totalUnclaimedChestsGc = useMemo(
    () => round2(unclaimedChests.reduce((sum, tier) => sum + tier.levelUpBonusGc, 0)),
    [unclaimedChests],
  )

  const readyVaultActionsCount =
    (rakeback.rakebackGc >= 0.01 ? 1 : 0) +
    (reloadReady ? 1 : 0) +
    (weeklyReady ? 1 : 0) +
    (monthlyReady ? 1 : 0) +
    (unclaimedChests.length > 0 ? 1 : 0)

  // Career Analytics
  const career = useMemo(
    () =>
      computeCareerAnalytics({
        ledger: history,
        totalWagered,
        totalWon,
        bestMultiplierByGame,
        unlockedRelics,
      }),
    [history, totalWagered, totalWon, bestMultiplierByGame, unlockedRelics],
  )

  // Solo Boss Chapters
  const bossChapters = useMemo(() => {
    const claimedBossSet = new Set(claimedBossChapterIds)
    return evaluateAllBossChapters({
      ledger: history,
      bestMultiplierByGame,
      totalWagered,
      vaultBalanceGc,
      prestigeRank,
      oddsMode,
    }).map((entry) => ({
      ...entry,
      claimed: claimedBossSet.has(entry.chapter.id),
    }))
  }, [
    history,
    bestMultiplierByGame,
    totalWagered,
    vaultBalanceGc,
    prestigeRank,
    oddsMode,
    claimedBossChapterIds,
  ])

  const readyBossCount = bossChapters.filter((c) => c.ready && !c.claimed).length
  const claimedBossCount = bossChapters.filter((c) => c.claimed).length
  const totalBossPoolGc = useMemo(
    () => SOLO_BOSS_CHAPTERS.reduce((sum, ch) => sum + ch.rewardGc, 0),
    [],
  )

  const filteredBossChapters = useMemo(() => {
    if (chapterFilter === 'ready') return bossChapters.filter((c) => c.ready && !c.claimed)
    if (chapterFilter === 'active') return bossChapters.filter((c) => !c.ready && !c.claimed)
    if (chapterFilter === 'claimed') return bossChapters.filter((c) => c.claimed)
    return bossChapters
  }, [bossChapters, chapterFilter])

  // Per-Game 5-Star Mastery
  const playedMastery = useMemo(
    () => computeGameMastery(history, bestMultiplierByGame),
    [history, bestMultiplierByGame],
  )
  const claimedMasterySet = useMemo(() => new Set(claimedMasteryIds), [claimedMasteryIds])

  const allMasteryEntries = useMemo<GameMasteryEntry[]>(() => {
    if (!showAllCatalogGames && playedMastery.length > 0) return playedMastery
    const bySlug = new Map(playedMastery.map((m) => [m.slug, m]))
    const merged: GameMasteryEntry[] = [...playedMastery]
    for (const game of GAME_CATALOG) {
      if (bySlug.has(game.slug)) continue
      merged.push({
        slug: game.slug,
        title: game.title,
        category: game.category,
        route: game.route,
        accent: game.accent,
        cover: game.cover,
        roundsPlayed: 0,
        wins: 0,
        hitRatePct: 0,
        totalStakedGc: 0,
        totalReturnedGc: 0,
        netProfitGc: 0,
        netRoiPct: 0,
        personalBestMult: 0,
        starRank: 0,
        rankTier: 'unranked',
        rankLabel: 'Unranked',
        rankAccent: '#64748b',
        nextTier: GAME_MASTERY_TIERS[0],
        roundsToNextStar: GAME_MASTERY_TIERS[0].minRounds,
        progressPct: 0,
        unlockedCrateIds: [],
      })
    }
    return merged
  }, [playedMastery, showAllCatalogGames])

  const masterySummary = useMemo(() => {
    let totalStars = 0
    let mythicCount = 0
    let claimableCrates = 0
    let claimableGc = 0
    for (const entry of playedMastery) {
      totalStars += entry.starRank
      if (entry.starRank === 5) mythicCount += 1
      for (const tier of GAME_MASTERY_TIERS) {
        if (entry.starRank < tier.star) break
        const crateId = makeMasteryCrateId(entry.slug, tier.star)
        if (!claimedMasterySet.has(crateId)) {
          claimableCrates += 1
          claimableGc = round2(claimableGc + tier.crateRewardGc)
        }
      }
    }
    return { totalStars, mythicCount, claimableCrates, claimableGc }
  }, [playedMastery, claimedMasterySet])

  const filteredMasteryEntries = useMemo(() => {
    const q = masteryQuery.trim().toLowerCase()
    return allMasteryEntries.filter((entry) => {
      if (q && !entry.title.toLowerCase().includes(q) && !entry.slug.toLowerCase().includes(q)) {
        return false
      }
      if (masteryFilter === 'claimable') {
        return entry.unlockedCrateIds.some((id) => !claimedMasterySet.has(id))
      }
      if (masteryFilter !== 'all' && entry.category !== masteryFilter) {
        return false
      }
      return true
    })
  }, [allMasteryEntries, masteryQuery, masteryFilter, claimedMasterySet])

  // Cosmetics context
  const cosmeticCtx = useMemo(
    () => ({
      effectiveVolumeGc: effectiveVolume,
      prestigeRank,
      claimedBossChapterIds,
      unlockedCosmeticIds,
    }),
    [effectiveVolume, prestigeRank, claimedBossChapterIds, unlockedCosmeticIds],
  )

  const equippedCabinet =
    getCosmeticById(equippedCosmetics.cabinetGlow) ?? getCosmeticsBySlot('cabinetGlow')[0]
  const equippedFelt =
    getCosmeticById(equippedCosmetics.tableFelt) ?? getCosmeticsBySlot('tableFelt')[0]
  const equippedAura =
    getCosmeticById(equippedCosmetics.profileAura) ?? getCosmeticsBySlot('profileAura')[0]

  const unlockedCosmeticCount = useMemo(
    () => COSMETIC_CATALOG.filter((item) => isCosmeticUnlocked(item, cosmeticCtx)).length,
    [cosmeticCtx],
  )

  // VIP Roadmap division open state
  const [openGroups, setOpenGroups] = useState<Record<VipTierGroup, boolean>>(() => {
    const initial: Record<VipTierGroup, boolean> = {
      core: false,
      platinum: false,
      diamond: false,
      obsidian: false,
      prestige: true,
    }
    initial[progress.current.group] = true
    return initial
  })

  const prestigePreviewTiers = useMemo<VipTierDef[]>(() => {
    const levels = new Set<number>()
    const currentStar = progress.prestigeLevel
    for (const tier of unclaimedChests) {
      if (tier.prestigeLevel > 0) {
        levels.add(tier.prestigeLevel)
        if (levels.size >= 2) break
      }
    }
    if (currentStar <= 0) {
      levels.add(1)
      levels.add(2)
      levels.add(3)
      levels.add(4)
    } else {
      levels.add(currentStar)
      levels.add(currentStar + 1)
      levels.add(currentStar + 2)
      levels.add(currentStar + 3)
    }
    return Array.from(levels)
      .sort((a, b) => a - b)
      .slice(0, 5)
      .map((lvl) => getPrestigeTierDef(lvl))
  }, [progress.prestigeLevel, unclaimedChests])

  const masteryCards = useMemo(() => {
    const ctx = {
      rounds: history,
      totalStreakClaims,
      unlockedRelicsCount: unlockedRelics.length,
    }
    return MASTERY_BADGES.map((badge) => ({
      badge,
      progress: evaluateBadgeProgress(badge, ctx),
      claimed: claimedBadges.includes(badge.id),
    }))
  }, [history, totalStreakClaims, unlockedRelics.length, claimedBadges])

  const masteryClaimedCount = masteryCards.filter((c) => c.claimed).length
  const masteryReadyCount = masteryCards.filter((c) => c.progress.unlocked && !c.claimed).length

  const ringRadius = 46
  const ringCircumference = 2 * Math.PI * ringRadius
  const ringOffset = ringCircumference * (1 - progress.progressPct / 100)

  const fireCelebration = (big = false) => {
    playSound(big ? 'bigwin' : 'win')
    triggerHaptic(big ? 'bigWin' : 'win')
    if (!reducedMotion) {
      confetti({
        particleCount: big ? 110 : 65,
        spread: big ? 88 : 68,
        origin: { y: 0.5 },
        colors: [
          equippedCabinet?.swatchPrimary ?? '#00e701',
          '#f5c451',
          '#c084fc',
          '#fde047',
        ],
      })
    }
  }

  const handleSelectTab = (tab: VipSubTab) => {
    playSound('click')
    triggerHaptic('tap')
    setActiveTab(tab)
  }

  const handleClaimRakeback = () => {
    const res = claimRakeback(Date.now())
    if (res.ok) {
      fireCelebration(false)
      setFeedback({
        text: `Claimed +${formatCompactGc(res.amountGc)} (${formatCredits(res.amountGc)}) uncapped virtual rakeback!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'No rakeback ready yet.', tone: 'info' })
    }
  }

  const handleClaimDailyReload = () => {
    const now = Date.now()
    const res = claimDailyReload(now)
    setNowMs(now)
    if (res.ok) {
      fireCelebration(false)
      setFeedback({
        text: `${progress.current.name} Daily Reload claimed: +${formatCompactGc(res.amountGc)} added to bankroll!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Daily reload is cooling down.', tone: 'info' })
    }
  }

  const handleClaimWeeklyBoost = () => {
    const now = Date.now()
    const res = claimWeeklyBoost(now)
    setNowMs(now)
    if (res.ok) {
      fireCelebration(false)
      setFeedback({
        text: `${progress.current.name} Weekly VIP Boost claimed: +${formatCompactGc(res.amountGc)} added to bankroll!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Weekly VIP boost is cooling down.', tone: 'info' })
    }
  }

  const handleClaimMonthlyBoost = () => {
    const now = Date.now()
    const res = claimMonthlyBoost(now)
    setNowMs(now)
    if (res.ok) {
      fireCelebration(true)
      setFeedback({
        text: `${progress.current.name} Monthly VIP Boost claimed: +${formatCompactGc(res.amountGc)} added to bankroll!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Monthly VIP boost is cooling down.', tone: 'info' })
    }
  }

  const handleClaimChest = (tierId: VipTierId) => {
    const res = claimTierBonus(tierId, Date.now())
    if (res.ok) {
      triggerHaptic('win')
      const tier = getVipTierById(tierId)
      setFeedback({
        text: `${tier?.name ?? 'VIP'} Level-Up Chest opened: +${formatCompactGc(res.amountGc)}!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Chest not yet available.', tone: 'info' })
    }
  }

  const handleClaimAllChests = () => {
    const res = claimAllTierBonuses(Date.now())
    if (res.ok) {
      fireCelebration(true)
      setFeedback({
        text: `Opened ${res.claimedCount} VIP Level-Up Chest${res.claimedCount === 1 ? '' : 's'} for +${formatCompactGc(res.totalGc)}!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: 'All currently unlocked VIP chests have been claimed.', tone: 'info' })
    }
  }

  const handleLockInVault = (amountGc: number) => {
    const res = depositToVault(amountGc, Date.now())
    if (res.ok) {
      playSound('cashout')
      triggerHaptic('cashout')
      setLockAmountInput('')
      setFeedback({
        text: `Locked ${formatCompactGc(res.amountGc)} into your GC Safe (Safe balance: ${formatCompactGc(res.vaultBalanceGc)}).`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Unable to lock GC into Safe.', tone: 'info' })
    }
  }

  const handleReleaseFromVault = (amountGc: number) => {
    const res = withdrawFromVault(amountGc, Date.now())
    if (res.ok) {
      playSound('cashout')
      triggerHaptic('cashout')
      setReleaseAmountInput('')
      setFeedback({
        text: `Moved ${formatCompactGc(res.amountGc)} back into your Playing Balance.`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Unable to move GC to Balance.', tone: 'info' })
    }
  }

  const handleClaimBadge = (badge: MasteryBadgeDef) => {
    const res = claimBadge(badge.id, badge.rewardGc, badge.vipXpReward)
    if (res.ok) {
      if (badge.rewardGc < 600) fireCelebration(false)
      else triggerHaptic('win')
      setFeedback({
        text: `Mastery Badge "${badge.title}" claimed: +${formatCredits(badge.rewardGc)} & +${Math.round(badge.vipXpReward * prestigePerks.xpMultiplier)} VIP XP!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Mastery badge already claimed.', tone: 'info' })
    }
  }

  const handleClaimBossChapter = (chapterId: string) => {
    const res = claimBossChapter(chapterId, Date.now())
    if (res.ok) {
      fireCelebration(true)
      const names = res.unlockedCosmetics
        .map((id) => getCosmeticById(id)?.name)
        .filter((n): n is string => Boolean(n))
      setFeedback({
        text:
          names.length > 0
            ? `Boss Chapter conquered! Claimed +${formatCompactGc(res.amountGc)}, +${res.vipXpAdded} VIP XP & unlocked ${names.join(' + ')}!`
            : `Boss Chapter conquered! Claimed +${formatCompactGc(res.amountGc)} & +${res.vipXpAdded} VIP XP!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Complete all stages to claim.', tone: 'info' })
    }
  }

  const handleClaimMasteryCrate = (slug: string, title: string, star: GameMasteryCrateStar) => {
    const res = claimMasteryCrate(slug, star, Date.now())
    if (res.ok) {
      fireCelebration(star >= 4)
      const tier = GAME_MASTERY_TIERS.find((t) => t.star === star)
      setFeedback({
        text: `${title} ${tier?.label ?? `★${star}`} Mastery Crate claimed: +${formatCompactGc(res.amountGc)} & +${res.vipXpAdded ?? 0} VIP XP!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Mastery crate not yet unlocked.', tone: 'info' })
    }
  }

  const handleClaimAllMasteryCrates = () => {
    const res = claimAllMasteryCrates(Date.now())
    if (res.ok) {
      fireCelebration(true)
      setFeedback({
        text: `Claimed ${res.claimedCount} Game Mastery Crate${res.claimedCount === 1 ? '' : 's'} for +${formatCompactGc(res.totalGc)} & +${res.totalVipXp} VIP XP!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: 'No unclaimed Mastery Crates ready yet.', tone: 'info' })
    }
  }

  const handleEquipCosmetic = (item: CosmeticItemDef) => {
    const res = equipCosmetic(item.slot, item.id)
    if (res.ok) {
      playSound('chip')
      triggerHaptic('tap')
      setFeedback({
        text: `Equipped "${item.name}" — your solo theme & profile loadout updated live.`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Cosmetic still locked.', tone: 'info' })
    }
  }

  const handleConfirmPrestigeAscend = () => {
    const res = ascendPrestige(Date.now())
    setConfirmAscend(false)
    if (res.ok) {
      fireCelebration(true)
      setFeedback({
        text: `Ascended to ${res.perks.label} (${res.perks.crestName})! +${formatCompactGc(res.tributeGc)} tribute · Permanent +${res.perks.xpBonusPct}% XP & +${res.perks.rakebackBoostPct}% Rakeback Boost active.`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Ascension threshold not yet reached.', tone: 'info' })
    }
  }

  const toggleGroup = (groupId: VipTierGroup) => {
    playSound('click')
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }))
  }

  const allGroupsExpanded = VIP_GROUP_CONFIG.every((g) => openGroups[g.id])
  const toggleAllGroups = () => {
    playSound('click')
    const nextVal = !allGroupsExpanded
    setOpenGroups({
      core: nextVal,
      platinum: nextVal,
      diamond: nextVal,
      obsidian: nextVal,
      prestige: nextVal,
    })
  }

  const renderTierCard = (tier: VipTierDef) => {
    const isCurrent = tier.id === progress.current.id
    const isUnlocked = effectiveVolume >= tier.minWagered
    const isClaimed = claimedSet.has(tier.id)
    return (
      <article
        key={tier.id}
        className={`relative flex min-w-0 flex-col justify-between rounded-2xl border p-4 transition ${
          isCurrent
            ? 'border-[#00e701]/75 bg-gradient-to-b from-[#00e701]/12 to-[var(--bg-panel)] shadow-[0_0_24px_rgba(0,231,1,0.16)]'
            : isUnlocked
              ? 'border-white/15 bg-[var(--bg-panel)]'
              : 'border-[var(--border)] bg-[var(--bg-panel)]/65 opacity-85'
        }`}
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span
              className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br ${tier.badgeBg} ring-1 ring-white/10`}
            >
              {tier.prestigeLevel > 0 ? (
                <Sparkles className="h-4 w-4" style={{ color: tier.accent }} />
              ) : (
                <Crown className="h-4 w-4" style={{ color: tier.accent }} />
              )}
            </span>
            {isCurrent ? (
              <span className="rounded-full bg-[#00e701] px-2 py-0.5 text-[10px] font-black uppercase text-[#04180b]">
                Current
              </span>
            ) : isUnlocked ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Unlocked
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                <Lock className="h-3 w-3" />
                Locked
              </span>
            )}
          </div>

          <h3 className="mt-2.5 truncate text-base font-black" style={{ color: tier.accent }}>
            {tier.name}
          </h3>
          <p
            title={formatCredits(tier.minWagered)}
            className="font-mono text-xs font-bold text-[var(--text-muted)] tabular-nums"
          >
            {formatCompactGc(tier.minWagered)} wagered
          </p>

          <div className="mt-3 space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Rakeback</span>
              <strong className="font-mono font-black text-[#00e701]">
                {formatPct(tier.rakebackPct)}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Daily Reload</span>
              <strong
                title={formatCredits(tier.dailyReloadGc)}
                className="font-mono font-black text-sky-300 tabular-nums"
              >
                {formatCompactGc(tier.dailyReloadGc)}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Level Chest</span>
              <strong
                title={formatCredits(tier.levelUpBonusGc)}
                className="font-mono font-black text-[var(--accent-gold)] tabular-nums"
              >
                {formatCompactGc(tier.levelUpBonusGc)}
              </strong>
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={!isUnlocked || isClaimed}
          onClick={() => handleClaimChest(tier.id)}
          title={
            isUnlocked
              ? formatCredits(tier.levelUpBonusGc)
              : `Unlock at ${formatCredits(tier.minWagered)}`
          }
          className={`mt-3.5 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${
            isClaimed
              ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : isUnlocked
                ? 'bg-[#00e701] text-[#04180b] hover:brightness-110'
                : 'border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
          } disabled:cursor-not-allowed`}
        >
          {isClaimed ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>Claimed</span>
            </>
          ) : isUnlocked ? (
            <>
              <Gift className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Claim +{formatCompactGc(tier.levelUpBonusGc)}</span>
            </>
          ) : (
            <>
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Locked</span>
            </>
          )}
        </button>
      </article>
    )
  }

  const renderCosmeticSection = (
    title: string,
    subtitle: string,
    slot: CosmeticSlot,
    equippedId: string,
  ) => {
    const items = getCosmeticsBySlot(slot)
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-white">{title}</h3>
            <p className="text-xs text-[var(--text-secondary)]">{subtitle}</p>
          </div>
          <span className="font-mono text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
            {items.filter((i) => isCosmeticUnlocked(i, cosmeticCtx)).length} / {items.length}{' '}
            Unlocked
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const unlocked = isCosmeticUnlocked(item, cosmeticCtx)
            const isEquipped = equippedId === item.id
            return (
              <article
                key={item.id}
                className={`flex min-w-0 flex-col justify-between rounded-2xl border p-3.5 transition ${
                  isEquipped
                    ? 'border-white/50 bg-[var(--bg-canvas)] shadow-lg'
                    : unlocked
                      ? 'border-[var(--border)] bg-[var(--bg-canvas)]/85 hover:border-white/25'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/50 opacity-80'
                }`}
                style={
                  isEquipped
                    ? {
                        borderColor: item.swatchPrimary,
                        boxShadow: `0 0 22px ${item.swatchGlow}`,
                      }
                    : undefined
                }
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="h-9 w-14 shrink-0 rounded-xl border border-white/15"
                      style={{
                        background:
                          slot === 'profileAura' && item.heroAuraBg
                            ? `${item.heroAuraBg}, #0d1117`
                            : `linear-gradient(135deg, ${item.swatchPrimary} 0%, ${item.swatchSecondary} 100%)`,
                        boxShadow: `inset 0 0 14px ${item.swatchGlow}`,
                      }}
                    />
                    {isEquipped ? (
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#04180b]"
                        style={{
                          backgroundColor:
                            item.id === 'none' ? '#94a3b8' : item.swatchPrimary,
                        }}
                      >
                        Equipped
                      </span>
                    ) : unlocked ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Unlocked
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                        <Lock className="h-3 w-3" />
                        Locked
                      </span>
                    )}
                  </div>

                  <h4 className="mt-2.5 text-sm font-black text-white">{item.name}</h4>
                  <p className="mt-0.5 text-[11px] leading-4 text-[var(--text-secondary)]">
                    {item.tagline}
                  </p>
                  <p className="mt-2 text-[10px] font-semibold text-[var(--text-muted)]">
                    {item.unlockLabel}
                  </p>
                </div>

                <div className="mt-3">
                  {isEquipped ? (
                    <button
                      type="button"
                      disabled
                      className="flex w-full cursor-default items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-black text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#00e701]" />
                      Active Loadout
                    </button>
                  ) : unlocked ? (
                    <button
                      type="button"
                      onClick={() => handleEquipCosmetic(item)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-xs font-black text-white transition hover:bg-white/20"
                    >
                      <Palette className="h-3.5 w-3.5" style={{ color: item.swatchPrimary }} />
                      Equip {item.name}
                    </button>
                  ) : item.requiredBossChapterId ? (
                    <button
                      type="button"
                      onClick={() => handleSelectTab('chapters')}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
                    >
                      <Swords className="h-3.5 w-3.5" />
                      View Boss Chapter →
                    </button>
                  ) : (
                    <div className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/60 px-3 py-2 text-[11px] font-bold text-[var(--text-muted)]">
                      <Lock className="h-3 w-3" />
                      Locked
                    </div>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <main className="mx-auto w-full max-w-6xl min-w-0 space-y-5 overflow-x-clip px-3 py-4 text-[var(--text-primary)] sm:space-y-6 sm:px-6 sm:py-6 lg:px-8">
      {/* ====================================================================
          HERO SOVEREIGN CARD + CONSOLIDATED VAULT & RELOAD DRAWER
          ==================================================================== */}
      <section
        className="relative overflow-hidden rounded-3xl border p-4 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-6 lg:p-7"
        style={{
          borderColor:
            equippedAura.id !== 'none'
              ? `${equippedAura.swatchPrimary}66`
              : `${equippedCabinet.swatchPrimary}4d`,
          background: `${equippedAura.heroAuraBg ?? ''}, var(--bg-panel)`,
          boxShadow:
            equippedAura.id !== 'none'
              ? `0 24px 60px rgba(0,0,0,0.48), 0 0 34px ${equippedAura.swatchGlow}`
              : undefined,
        }}
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1 space-y-3">
            {/* Badges Strip */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.16em] sm:text-[11px]"
                style={{
                  borderColor: `${equippedCabinet.swatchPrimary}66`,
                  backgroundColor: `${equippedCabinet.swatchPrimary}18`,
                  color: equippedCabinet.swatchPrimary,
                }}
              >
                <Crown className="h-3.5 w-3.5 shrink-0" />
                Solo VIP Command Hub
              </span>

              <button
                type="button"
                onClick={() => handleSelectTab('cosmetics')}
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider transition hover:brightness-110 sm:text-[11px]"
                style={{
                  borderColor: `${prestigePerks.crestAccent}66`,
                  backgroundColor: `${prestigePerks.crestAccent}1a`,
                  color: prestigePerks.crestAccent,
                }}
                title={`${prestigePerks.crestName} · +${prestigePerks.xpBonusPct}% Bonus VIP XP · +${prestigePerks.rakebackBoostPct}% Rakeback Boost`}
              >
                <PrestigeCrestGlyph
                  icon={prestigePerks.crestIcon}
                  color={prestigePerks.crestAccent}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>
                  {prestigeRank > 0
                    ? `${prestigePerks.label} · +${prestigePerks.xpBonusPct}% XP · +${prestigePerks.rakebackBoostPct}% RB`
                    : prestigeEval.canAscend
                      ? 'Prestige I Ready!'
                      : 'Prestige 0'}
                </span>
              </button>

              {equippedAura.id !== 'none' && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider"
                  style={{
                    borderColor: `${equippedAura.swatchPrimary}55`,
                    backgroundColor: `${equippedAura.swatchPrimary}14`,
                    color: equippedAura.swatchPrimary,
                  }}
                >
                  <Sparkles className="h-3 w-3 shrink-0" />
                  {equippedAura.name}
                </span>
              )}

              <Link
                to="/profile"
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/60 bg-gradient-to-r from-amber-400/20 to-[#00e701]/15 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 transition hover:border-amber-300 hover:brightness-110 sm:text-[11px]"
              >
                <Trophy className="h-3 w-3 shrink-0 text-amber-300" />
                Open Profile Passport →
              </Link>
            </div>

            {/* Unlimited VIP Tier + Level Headline */}
            <div>
              <h1 className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-2xl font-black tracking-tight sm:text-3xl lg:text-4xl">
                <span style={{ color: progress.current.accent }}>{progress.current.name}</span>
                <span className="text-lg font-black text-white/45 sm:text-2xl">·</span>
                <span className="font-mono text-xl font-black text-white tabular-nums sm:text-3xl">
                  LV {level.toLocaleString('en-US')}
                </span>
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-bold sm:text-sm">
                <span className="font-mono font-black text-[#00e701] tabular-nums">
                  {formatPct(effectiveRakebackPct)} Uncapped Rakeback
                </span>
                {prestigeRank > 0 && (
                  <span className="rounded-md bg-white/5 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-200 tabular-nums">
                    ({formatPct(progress.current.rakebackPct)} base +{' '}
                    {formatPct(prestigePerks.rakebackBoostPct)} {prestigePerks.label})
                  </span>
                )}
                {progress.prestigeLevel > 0 && (
                  <span className="rounded-md border border-yellow-300/45 bg-yellow-400/15 px-2 py-0.5 font-mono text-[11px] font-black text-yellow-200">
                    Apex ★{progress.prestigeLevel}
                  </span>
                )}
              </div>
            </div>

            {/* Compact Sovereign KPI Strip (2x2 on 360px, wrap row on sm+) */}
            <div className="grid grid-cols-2 gap-2 pt-0.5 text-xs sm:flex sm:flex-wrap">
              <div
                title={formatCredits(balance)}
                className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2"
              >
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Bankroll
                </span>
                <strong className="block truncate font-mono text-sm font-black text-[#00e701] tabular-nums">
                  {formatCompactGc(balance)}
                </strong>
              </div>
              <div
                title={formatCredits(vaultBalanceGc)}
                className="min-w-0 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2"
              >
                <span className="block text-[10px] font-bold uppercase tracking-wider text-amber-300/90">
                  GC Safe
                </span>
                <strong className="block truncate font-mono text-sm font-black text-amber-200 tabular-nums">
                  {formatCompactGc(vaultBalanceGc)}
                </strong>
              </div>
              <div
                title={`+${bonusVipXp.toLocaleString('en-US')} Bonus VIP XP`}
                className="min-w-0 rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-2"
              >
                <span className="block text-[10px] font-bold uppercase tracking-wider text-sky-300/90">
                  Bonus VIP XP
                </span>
                <strong className="block truncate font-mono text-sm font-black text-sky-200 tabular-nums">
                  +{formatCompactGc(bonusVipXp, false)}
                </strong>
              </div>
              <div
                title={formatCredits(totalRewardsClaimedGc)}
                className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2"
              >
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Total Claimed
                </span>
                <strong className="block truncate font-mono text-sm font-black text-[var(--accent-gold)] tabular-nums">
                  {formatCompactGc(totalRewardsClaimedGc)}
                </strong>
              </div>
            </div>
          </div>

          {/* Live SVG Progress Ring — Compact & Safe on 360px */}
          <div className="flex w-full shrink-0 items-center gap-3.5 rounded-2xl border border-white/10 bg-[var(--bg-canvas)]/85 p-3.5 backdrop-blur-sm sm:w-auto sm:gap-4 sm:p-4">
            <div className="relative flex h-24 w-24 shrink-0 items-center justify-center sm:h-28 sm:w-28">
              <svg
                viewBox="0 0 112 112"
                className="h-full w-full -rotate-90"
                aria-label="VIP tier progress ring"
              >
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="9"
                />
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke={progress.current.accent}
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  style={{ transition: 'stroke-dashoffset 0.55s ease-out' }}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center px-1 text-center">
                <Crown className="h-4 w-4" style={{ color: progress.current.accent }} />
                <span className="mt-0.5 font-mono text-base font-black tabular-nums sm:text-lg">
                  {progress.progressPct.toFixed(1).replace(/\.0$/, '')}%
                </span>
                <span className="max-w-[72px] truncate text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Next Tier
                </span>
              </div>
            </div>

            <div className="min-w-0 flex-1 space-y-1 text-xs sm:min-w-[144px]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Next Milestone
              </p>
              <p
                className="truncate text-sm font-black sm:text-base"
                style={{ color: progress.next.accent }}
              >
                {progress.next.name}
              </p>
              <p
                title={formatCredits(progress.remainingGc)}
                className="truncate text-[11px] text-[var(--text-secondary)] tabular-nums"
              >
                {formatCompactGc(progress.remainingGc)} to go
              </p>
              <p
                title={formatCredits(progress.next.levelUpBonusGc)}
                className="truncate font-mono text-[11px] font-bold text-[var(--accent-gold)] tabular-nums"
              >
                +{formatCompactGc(progress.next.levelUpBonusGc)} Chest
              </p>
              <p className="truncate text-[10px] font-bold text-[#00e701] tabular-nums">
                {formatPct(progress.next.rakebackPct)} RB ·{' '}
                {formatCompactGc(progress.next.dailyReloadGc)}/day
              </p>
            </div>
          </div>
        </div>

        {/* Full-Width Tier Progress Bar */}
        <div className="mt-5">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold sm:text-xs">
            <span
              style={{ color: progress.current.accent }}
              title={formatCredits(progress.current.minWagered)}
            >
              {progress.current.name} ({formatCompactGc(progress.current.minWagered)})
            </span>
            <span
              title={`${formatCredits(effectiveVolume)} / ${formatCredits(progress.next.minWagered)}`}
              className="font-mono text-[var(--text-secondary)] tabular-nums"
            >
              {formatCompactGc(effectiveVolume)} / {formatCompactGc(progress.next.minWagered)}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-[var(--bg-canvas)] ring-1 ring-white/10">
            <motion.div
              initial={reducedMotion ? false : { width: 0 }}
              animate={{ width: `${progress.progressPct}%` }}
              transition={{ duration: 0.55, ease: 'easeOut' }}
              className="h-full rounded-full"
              style={{
                background: `linear-gradient(90deg, ${equippedCabinet.swatchPrimary} 0%, var(--accent-gold) 55%, #c084fc 100%)`,
              }}
            />
          </div>
        </div>

        {/* Clean Consolidated Vault & Reload Drawer */}
        <div className="mt-5 overflow-hidden rounded-2xl border border-white/10 bg-[var(--bg-canvas)]/80">
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setVaultDrawerOpen((prev) => !prev)
            }}
            aria-expanded={vaultDrawerOpen}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-white/[0.03]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#00e701]/15 text-[#00e701]">
                <Gift className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-black uppercase tracking-wider text-white sm:text-sm">
                  Consolidated Vault & Reload Drawer
                </p>
                <p className="truncate text-[11px] text-[var(--text-muted)]">
                  Instant Rakeback · Daily Reload · Weekly/Monthly Boosts · Level Chests
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {readyVaultActionsCount > 0 ? (
                <span className="rounded-full bg-[#00e701] px-2.5 py-0.5 font-mono text-[10px] font-black uppercase text-[#04180b] tabular-nums">
                  {readyVaultActionsCount} Ready
                </span>
              ) : (
                <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                  Synced
                </span>
              )}
              <ChevronDown
                className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${
                  vaultDrawerOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
          </button>

          {vaultDrawerOpen && (
            <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] p-3.5 sm:grid-cols-2 xl:grid-cols-4">
              {/* 1. Instant Uncapped Rakeback */}
              <div className="flex min-w-0 flex-col justify-between rounded-xl border border-[#00e701]/30 bg-[var(--bg-panel)] p-3.5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-white">
                      <Percent className="h-3.5 w-3.5 text-[#00e701]" />
                      Instant Rakeback
                    </span>
                    <span className="rounded-full bg-[#00e701]/15 px-2 py-0.5 font-mono text-[10px] font-black text-[#00e701]">
                      {formatPct(effectiveRakebackPct)}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-baseline justify-between gap-2">
                    <span className="text-[11px] text-[var(--text-muted)]">Claimable</span>
                    <strong
                      title={formatCredits(rakeback.rakebackGc)}
                      className="font-mono text-base font-black text-[#00e701] tabular-nums"
                    >
                      {formatCompactGc(rakeback.rakebackGc)}
                    </strong>
                  </div>
                  <p
                    title={formatCredits(totalRakebackClaimedGc)}
                    className="mt-0.5 text-[10px] text-[var(--text-muted)] tabular-nums"
                  >
                    Unclaimed vol: {formatCompactGc(rakeback.unclaimedVolumeGc)} · Lifetime:{' '}
                    {formatCompactGc(totalRakebackClaimedGc)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={rakeback.rakebackGc < 0.01}
                  onClick={handleClaimRakeback}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#00e701] px-3 py-2 text-xs font-black text-[#04180b] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Coins className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {rakeback.rakebackGc >= 0.01
                      ? `Claim +${formatCompactGc(rakeback.rakebackGc)}`
                      : 'Wager to Build'}
                  </span>
                </button>
              </div>

              {/* 2. Daily Reload */}
              <div className="flex min-w-0 flex-col justify-between rounded-xl border border-[var(--accent-gold)]/30 bg-[var(--bg-panel)] p-3.5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-white">
                      <RefreshCw className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
                      Daily Reload
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                        reloadReady
                          ? 'bg-[#00e701]/20 text-[#00e701]'
                          : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                      }`}
                    >
                      {reloadReady ? 'Ready' : '24h'}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-baseline justify-between gap-2">
                    <span className="text-[11px] text-[var(--text-muted)]">Tier Refill</span>
                    <strong
                      title={formatCredits(progress.current.dailyReloadGc)}
                      className="font-mono text-base font-black text-[var(--accent-gold)] tabular-nums"
                    >
                      +{formatCompactGc(progress.current.dailyReloadGc)}
                    </strong>
                  </div>
                  <p className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                    <Timer className="h-3 w-3 shrink-0" />
                    {reloadReady ? 'Available right now' : `Next in ${formatDurationHms(reloadRemainingMs)}`}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!reloadReady}
                  onClick={handleClaimDailyReload}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#ffce00] to-[#d49b27] px-3 py-2 text-xs font-black text-[#0f212e] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {reloadReady
                      ? `Claim +${formatCompactGc(progress.current.dailyReloadGc)}`
                      : formatDurationHms(reloadRemainingMs)}
                  </span>
                </button>
              </div>

              {/* 3. Weekly & Monthly Boosts */}
              <div className="flex min-w-0 flex-col justify-between rounded-xl border border-sky-400/30 bg-[var(--bg-panel)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-black text-white">
                    <CalendarClock className="h-3.5 w-3.5 text-sky-300" />
                    Weekly & Monthly
                  </span>
                  <span className="rounded-full bg-sky-400/15 px-2 py-0.5 font-mono text-[10px] font-black text-sky-200">
                    {(weeklyReady ? 1 : 0) + (monthlyReady ? 1 : 0)}/2
                  </span>
                </div>
                <div className="mt-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                    <div className="min-w-0">
                      <span className="block text-[9px] font-black uppercase text-sky-300">
                        7d Weekly
                      </span>
                      <strong
                        title={formatCredits(weeklyBoost.amountGc)}
                        className="block truncate font-mono text-xs font-black text-white tabular-nums"
                      >
                        +{formatCompactGc(weeklyBoost.amountGc)}
                      </strong>
                    </div>
                    <button
                      type="button"
                      disabled={!weeklyReady}
                      onClick={handleClaimWeeklyBoost}
                      className="shrink-0 rounded-lg bg-sky-400 px-2.5 py-1 text-[10px] font-black text-[#041825] transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-[var(--bg-panel)] disabled:text-[var(--text-muted)]"
                    >
                      {weeklyReady ? 'Claim' : formatDurationCompact(weeklyRemainingMs)}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                    <div className="min-w-0">
                      <span className="block text-[9px] font-black uppercase text-amber-300">
                        30d Monthly
                      </span>
                      <strong
                        title={formatCredits(monthlyBoost.amountGc)}
                        className="block truncate font-mono text-xs font-black text-white tabular-nums"
                      >
                        +{formatCompactGc(monthlyBoost.amountGc)}
                      </strong>
                    </div>
                    <button
                      type="button"
                      disabled={!monthlyReady}
                      onClick={handleClaimMonthlyBoost}
                      className="shrink-0 rounded-lg bg-amber-400 px-2.5 py-1 text-[10px] font-black text-[#1c1303] transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-[var(--bg-panel)] disabled:text-[var(--text-muted)]"
                    >
                      {monthlyReady ? 'Claim' : formatDurationCompact(monthlyRemainingMs)}
                    </button>
                  </div>
                </div>
              </div>

              {/* 4. Milestone Level-Up Chests */}
              <div className="flex min-w-0 flex-col justify-between rounded-xl border border-fuchsia-400/30 bg-[var(--bg-panel)] p-3.5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-white">
                      <Gift className="h-3.5 w-3.5 text-fuchsia-300" />
                      Milestone Chests
                    </span>
                    <span className="rounded-full bg-fuchsia-400/15 px-2 py-0.5 font-mono text-[10px] font-black text-fuchsia-200 tabular-nums">
                      {unclaimedChests.length} Ready
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-baseline justify-between gap-2">
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {unclaimedChests.length > 0 ? 'Unclaimed Pool' : 'Next Chest'}
                    </span>
                    <strong
                      title={
                        unclaimedChests.length > 0
                          ? formatCredits(totalUnclaimedChestsGc)
                          : formatCredits(progress.next.levelUpBonusGc)
                      }
                      className="font-mono text-base font-black text-fuchsia-300 tabular-nums"
                    >
                      +
                      {unclaimedChests.length > 0
                        ? formatCompactGc(totalUnclaimedChestsGc)
                        : formatCompactGc(progress.next.levelUpBonusGc)}
                    </strong>
                  </div>
                  <p className="mt-0.5 text-[10px] text-[var(--text-muted)] tabular-nums">
                    {claimedTierBonuses.length} / {unlockedTiers.length} unlocked claimed
                  </p>
                </div>
                <button
                  type="button"
                  disabled={unclaimedChests.length === 0}
                  onClick={handleClaimAllChests}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-fuchsia-300/60 bg-fuchsia-500/25 px-3 py-2 text-xs font-black text-fuchsia-50 transition hover:bg-fuchsia-500/40 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Gift className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {unclaimedChests.length > 1
                      ? `Claim All (${unclaimedChests.length})`
                      : unclaimedChests.length === 1
                        ? `Claim ${unclaimedChests[0].name}`
                        : `At ${formatCompactGc(progress.next.minWagered)}`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
              feedback.tone === 'success'
                ? 'border-[#00e701]/45 bg-[#00e701]/12 text-[#00e701]'
                : 'border-sky-400/35 bg-sky-500/10 text-sky-200'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">{feedback.text}</span>
          </div>
        )}
      </section>

      {/* ====================================================================
          LIVE TICKING RAKEBACK STRIP + GC SAFE QUICK-LOCK CARD
          ==================================================================== */}
      <section
        aria-label="Live VIP Rakeback and GC Safe Quick-Lock"
        className="grid gap-4 lg:grid-cols-2"
      >
        {/* Live Ticking Rakeback Strip */}
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#00e701]/40 bg-[linear-gradient(115deg,rgba(0,231,1,0.12),rgba(56,189,248,0.06),transparent),var(--bg-panel)] p-4 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#00e701]/45 bg-[#00e701]/15 text-[#00e701]">
                <Percent className="h-4 w-4" />
              </span>
              <div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`h-2 w-2 rounded-full bg-[#00e701] transition-opacity ${
                      Math.floor(nowMs / 1000) % 2 === 0 ? 'opacity-100' : 'opacity-40'
                    }`}
                  />
                  <h2 className="text-sm font-black uppercase tracking-wider text-white">
                    Live Ticking VIP Rakeback
                  </h2>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Active rate <strong className="text-[#00e701]">{formatPct(effectiveRakebackPct)}</strong> (5%–25% tiers)
                </p>
              </div>
            </div>
            <span className="rounded-lg border border-[#00e701]/35 bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-base font-black text-[#00e701] tabular-nums">
              {formatCredits(rakeback.rakebackGc)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
            <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
              Lifetime claimed: {formatCompactGc(totalRakebackClaimedGc)}
            </span>
            <button
              type="button"
              disabled={rakeback.rakebackGc < 0.01}
              onClick={handleClaimRakeback}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_18px_rgba(0,231,1,0.28)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Coins className="h-3.5 w-3.5" />
              Claim Rakeback
            </button>
          </div>
        </div>

        {/* GC Safe Quick-Lock Card */}
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-400/35 bg-[linear-gradient(115deg,rgba(245,196,81,0.12),transparent),var(--bg-panel)] p-4 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-300/45 bg-amber-400/15 text-amber-300">
                <Vault className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider text-white">
                  GC Safe Quick-Lock
                </h2>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Balance <strong className="text-[#00e701] tabular-nums">{formatCompactGc(balance)}</strong> · Safe{' '}
                  <strong className="text-amber-200 tabular-nums">{formatCompactGc(vaultBalanceGc)}</strong>
                </p>
              </div>
            </div>
            <Link
              to="/profile"
              className="rounded-lg border border-amber-300/40 bg-amber-400/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 transition hover:bg-amber-400/20"
            >
              Passport →
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
            {[
              { label: 'Lock 25%', amt: round2(balance * 0.25) },
              { label: 'Lock 50%', amt: round2(balance * 0.5) },
              { label: 'Lock Max', amt: balance },
            ].map((chip) => (
              <button
                key={chip.label}
                type="button"
                disabled={chip.amt < 0.01}
                onClick={() => handleLockInVault(chip.amt)}
                className="flex-1 rounded-xl border border-amber-400/35 bg-amber-400/12 px-2.5 py-2 text-[11px] font-black text-amber-200 transition hover:border-amber-300 hover:bg-amber-400/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {chip.label}
              </button>
            ))}
            <button
              type="button"
              disabled={vaultBalanceGc < 0.01}
              onClick={() => handleReleaseFromVault(vaultBalanceGc)}
              className="flex-1 rounded-xl border border-[#00e701]/45 bg-[#00e701]/12 px-2.5 py-2 text-[11px] font-black text-[#00e701] transition hover:bg-[#00e701]/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Move to Balance
            </button>
          </div>
        </div>
      </section>

      {/* ====================================================================
          4 CLEAN SUB-TABS NAVIGATION (2x2 on 360px, 4-col bar on sm+)
          ==================================================================== */}
      <nav
        aria-label="VIP progression sections"
        role="tablist"
        className="grid grid-cols-2 gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-2 sm:grid-cols-4"
      >
        {(
          [
            {
              id: 'overview' as const,
              label: 'Overview & Vault',
              shortLabel: 'Overview',
              icon: Vault,
              badge: masteryReadyCount > 0 ? `${masteryReadyCount}` : null,
              badgeTone: 'emerald',
            },
            {
              id: 'chapters' as const,
              label: 'Solo Boss Chapters',
              shortLabel: 'Boss Chapters',
              icon: Swords,
              badge: readyBossCount > 0 ? `${readyBossCount}` : `${claimedBossCount}/8`,
              badgeTone: readyBossCount > 0 ? 'emerald' : 'muted',
            },
            {
              id: 'mastery' as const,
              label: 'Game Mastery',
              shortLabel: 'Mastery',
              icon: Star,
              badge:
                masterySummary.claimableCrates > 0
                  ? `${masterySummary.claimableCrates}`
                  : `★${masterySummary.totalStars}`,
              badgeTone: masterySummary.claimableCrates > 0 ? 'emerald' : 'muted',
            },
            {
              id: 'cosmetics' as const,
              label: 'Cosmetics & Prestige',
              shortLabel: 'Cosmetics',
              icon: Palette,
              badge: prestigeEval.canAscend
                ? 'Ascend'
                : `${unlockedCosmeticCount}/${COSMETIC_CATALOG.length}`,
              badgeTone: prestigeEval.canAscend ? 'gold' : 'muted',
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => handleSelectTab(tab.id)}
              className={`flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-black transition sm:justify-center sm:px-3.5 ${
                isActive
                  ? 'border-[#00e701]/65 bg-[#00e701]/14 text-white shadow-[0_0_18px_rgba(0,231,1,0.14)]'
                  : 'border-transparent bg-[var(--bg-canvas)]/60 text-[var(--text-secondary)] hover:border-white/15 hover:text-white'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Icon
                  className="h-4 w-4 shrink-0"
                  style={{
                    color: isActive ? equippedCabinet.swatchPrimary : undefined,
                  }}
                />
                <span className="truncate sm:hidden">{tab.shortLabel}</span>
                <span className="hidden truncate sm:inline">{tab.label}</span>
              </span>
              {tab.badge && (
                <span
                  className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums ${
                    tab.badgeTone === 'emerald'
                      ? 'bg-[#00e701] text-[#04180b]'
                      : tab.badgeTone === 'gold'
                        ? 'bg-amber-400 text-[#1a1203]'
                        : 'bg-white/10 text-[var(--text-secondary)]'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* ====================================================================
          TAB 1: OVERVIEW & VAULT
          ==================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Live Career Analytics */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-black tracking-tight text-white sm:text-xl">
                  Live Career Analytics
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  True lifetime performance across all settled Virtual GC rounds.
                </p>
              </div>
              <Link
                to="/insights"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
              >
                Full Telemetry →
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <div
                title={formatCredits(career.trueNetPnlGc)}
                className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5"
              >
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  True Net P&L
                </span>
                <strong
                  className={`mt-1 block truncate font-mono text-base font-black tabular-nums sm:text-lg ${
                    career.trueNetPnlGc >= 0 ? 'text-[#00e701]' : 'text-rose-400'
                  }`}
                >
                  {career.trueNetPnlGc >= 0 ? '+' : ''}
                  {formatCompactGc(career.trueNetPnlGc)}
                </strong>
                <span className="mt-0.5 block truncate text-[10px] text-[var(--text-muted)]">
                  Excl. reloads & vault
                </span>
              </div>

              <div
                title={formatCredits(career.lifetimeWageredGc)}
                className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5"
              >
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Lifetime Wagered
                </span>
                <strong className="mt-1 block truncate font-mono text-base font-black text-white tabular-nums sm:text-lg">
                  {formatCompactGc(career.lifetimeWageredGc)}
                </strong>
                <span className="mt-0.5 block truncate text-[10px] text-[var(--text-muted)] tabular-nums">
                  {career.distinctGamesPlayed} arenas played
                </span>
              </div>

              <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Overall Hit Rate
                </span>
                <strong className="mt-1 block truncate font-mono text-base font-black text-sky-300 tabular-nums sm:text-lg">
                  {formatPct(career.hitRatePct)}
                </strong>
                <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                  {career.totalWins} / {career.totalRounds} rounds
                </span>
              </div>

              <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Peak Multiplier
                </span>
                <strong className="mt-1 block truncate font-mono text-base font-black text-[var(--accent-gold)] tabular-nums sm:text-lg">
                  {career.peakMultiplier > 0 ? formatMultiplier(career.peakMultiplier) : '—'}
                </strong>
                <span className="mt-0.5 block truncate text-[10px] text-[var(--text-muted)]">
                  {career.peakMultiplierGame ?? 'No hits yet'}
                </span>
              </div>

              <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Favorite Arena
                </span>
                {career.favoriteArena ? (
                  <Link
                    to={career.favoriteArena.route}
                    className="mt-1 block truncate text-sm font-black transition hover:underline sm:text-base"
                    style={{ color: career.favoriteArena.accent }}
                  >
                    {career.favoriteArena.title}
                  </Link>
                ) : (
                  <Link
                    to="/"
                    className="mt-1 block truncate text-sm font-black text-white/70 hover:text-white"
                  >
                    Explore Lobby →
                  </Link>
                )}
                <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                  {career.favoriteArena
                    ? `${career.favoriteArena.roundsPlayed} rounds`
                    : 'Play to rank'}
                </span>
              </div>

              <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Longest Streak
                </span>
                <strong className="mt-1 block truncate font-mono text-base font-black text-fuchsia-300 tabular-nums sm:text-lg">
                  {career.longestWinStreak} {career.longestWinStreak === 1 ? 'Win' : 'Wins'}
                </strong>
                <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                  Active: {career.currentWinStreak}
                </span>
              </div>
            </div>
          </section>

          {/* Consolidated Personal GC Safe */}
          <section className="rounded-3xl border border-amber-400/30 bg-[radial-gradient(ellipse_at_top_left,rgba(245,196,81,0.10),transparent_55%),var(--bg-panel)] p-4 shadow-lg sm:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-amber-300/45 bg-amber-400/15 text-amber-300">
                  <Vault className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
                    <Lock className="h-3 w-3" />
                    Tilt-Lock Virtual GC Safe
                  </div>
                  <h2 className="mt-0.5 text-lg font-black tracking-tight text-white sm:text-xl">
                    Personal GC Safe
                  </h2>
                  <p className="mt-1 max-w-xl text-xs text-[var(--text-secondary)]">
                    Lock Virtual GC profits safely outside your active playing balance.
                    Safe transfers are instant and never alter wager volume or true P&amp;L.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs sm:flex sm:flex-wrap sm:gap-2.5">
                <div
                  title={formatCredits(vaultBalanceGc)}
                  className="min-w-0 rounded-2xl border border-amber-400/45 bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <span className="block truncate text-[10px] font-bold uppercase text-amber-300">
                    In Vault
                  </span>
                  <strong className="block truncate font-mono text-sm font-black text-amber-200 tabular-nums sm:text-base">
                    {formatCompactGc(vaultBalanceGc)}
                  </strong>
                </div>
                <div
                  title={formatCredits(balance)}
                  className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <span className="block truncate text-[10px] font-bold uppercase text-[var(--text-muted)]">
                    Bankroll
                  </span>
                  <strong className="block truncate font-mono text-sm font-black text-[#00e701] tabular-nums sm:text-base">
                    {formatCompactGc(balance)}
                  </strong>
                </div>
                <div
                  title={formatCredits(balance + vaultBalanceGc)}
                  className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <span className="block truncate text-[10px] font-bold uppercase text-[var(--text-muted)]">
                    Combined
                  </span>
                  <strong className="block truncate font-mono text-sm font-black text-white tabular-nums sm:text-base">
                    {formatCompactGc(balance + vaultBalanceGc)}
                  </strong>
                </div>
              </div>
            </div>

            <div className="mt-4 grid gap-3.5 md:grid-cols-2">
              {/* Lock in Vault */}
              <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-3.5 sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-1.5 text-sm font-black text-white">
                    <ArrowDownToLine className="h-4 w-4 text-amber-300" />
                    Lock in Vault
                  </h3>
                  <span className="truncate font-mono text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
                    Avail: {formatCompactGc(balance)}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-4 gap-2">
                  {[0.1, 0.25, 0.5, 0.75].map((ratio) => {
                    const pctLabel = `${Math.round(ratio * 100)}%`
                    const amt = round2(balance * ratio)
                    return (
                      <button
                        key={pctLabel}
                        type="button"
                        disabled={amt < 0.01}
                        onClick={() => handleLockInVault(amt)}
                        title={formatCredits(amt)}
                        className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-2 py-2 font-mono text-xs font-black text-amber-200 transition hover:border-amber-300 hover:bg-amber-400/20 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {pctLabel}
                      </button>
                    )
                  })}
                </div>

                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={lockAmountInput}
                    onChange={(e) => setLockAmountInput(e.target.value)}
                    placeholder="Custom GC amount…"
                    aria-label="Custom virtual GC amount to lock in Vault"
                    className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 font-mono text-xs font-bold text-white outline-none placeholder:text-[var(--text-muted)] focus:border-amber-400/60"
                  />
                  <button
                    type="button"
                    disabled={!lockAmountInput || Number(lockAmountInput) <= 0 || balance <= 0}
                    onClick={() => handleLockInVault(Number(lockAmountInput))}
                    className="shrink-0 rounded-xl bg-amber-400 px-4 py-2 text-xs font-black uppercase tracking-wider text-[#1a1203] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Lock GC
                  </button>
                </div>
              </div>

              {/* Release to Bankroll */}
              <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-3.5 sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-1.5 text-sm font-black text-white">
                    <ArrowUpFromLine className="h-4 w-4 text-[#00e701]" />
                    Release to Bankroll
                  </h3>
                  <span className="truncate font-mono text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
                    Vault: {formatCompactGc(vaultBalanceGc)}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2">
                  {[0.25, 0.5, 1].map((ratio) => {
                    const pctLabel = ratio === 1 ? '100%' : `${Math.round(ratio * 100)}%`
                    const amt = ratio === 1 ? vaultBalanceGc : round2(vaultBalanceGc * ratio)
                    return (
                      <button
                        key={pctLabel}
                        type="button"
                        disabled={amt < 0.01}
                        onClick={() => handleReleaseFromVault(amt)}
                        title={formatCredits(amt)}
                        className="rounded-xl border border-[#00e701]/30 bg-[#00e701]/10 px-2 py-2 font-mono text-xs font-black text-[#00e701] transition hover:border-[#00e701] hover:bg-[#00e701]/20 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {pctLabel}
                      </button>
                    )
                  })}
                </div>

                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={releaseAmountInput}
                    onChange={(e) => setReleaseAmountInput(e.target.value)}
                    placeholder="Custom GC amount…"
                    aria-label="Custom virtual GC amount to release to bankroll"
                    className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 font-mono text-xs font-bold text-white outline-none placeholder:text-[var(--text-muted)] focus:border-[#00e701]/60"
                  />
                  <button
                    type="button"
                    disabled={
                      !releaseAmountInput ||
                      Number(releaseAmountInput) <= 0 ||
                      vaultBalanceGc <= 0
                    }
                    onClick={() => handleReleaseFromVault(Number(releaseAmountInput))}
                    className="shrink-0 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#04180b] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Release GC
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Infinite VIP Tier Roadmap */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-black tracking-tight text-white sm:text-xl">
                  Infinite VIP Tier Roadmap
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Bronze → Platinum III → Diamond V → Obsidian V → Endless Apex Prestige ★∞
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleAllGroups}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
                >
                  {allGroupsExpanded ? 'Collapse All' : 'Expand All'}
                </button>
                <Link
                  to="/missions"
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[#00e701]/50 hover:text-white"
                >
                  Missions →
                </Link>
              </div>
            </div>

            <div className="space-y-3">
              {VIP_GROUP_CONFIG.map((group) => {
                const isOpen = openGroups[group.id]
                const groupTiers =
                  group.id === 'prestige'
                    ? prestigePreviewTiers
                    : VIP_TIERS.filter((tier) => tier.group === group.id)
                const unlockedInGroup =
                  group.id === 'prestige'
                    ? progress.prestigeLevel
                    : groupTiers.filter((t) => effectiveVolume >= t.minWagered).length
                const unclaimedInGroup =
                  group.id === 'prestige'
                    ? unclaimedChests.filter((t) => t.prestigeLevel > 0).length
                    : groupTiers.filter(
                        (t) => effectiveVolume >= t.minWagered && !claimedSet.has(t.id),
                      ).length
                const hasCurrent = progress.current.group === group.id

                return (
                  <div
                    key={group.id}
                    className={`overflow-hidden rounded-2xl border transition ${
                      hasCurrent
                        ? 'border-white/25 bg-[var(--bg-panel)]'
                        : 'border-[var(--border)] bg-[var(--bg-panel)]/80'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id)}
                      aria-expanded={isOpen}
                      className="flex w-full flex-wrap items-center justify-between gap-2.5 px-4 py-3.5 text-left transition hover:bg-white/[0.02] sm:px-5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/10"
                          style={{ backgroundColor: `${group.accent}20`, color: group.accent }}
                        >
                          {group.id === 'prestige' ? (
                            <InfinityIcon className="h-5 w-5" />
                          ) : (
                            <Crown className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3
                              className="text-sm font-black sm:text-base"
                              style={{ color: group.accent }}
                            >
                              {group.title}
                            </h3>
                            {hasCurrent && (
                              <span className="rounded-full bg-[#00e701]/20 px-2 py-0.5 text-[10px] font-black uppercase text-[#00e701]">
                                Current
                              </span>
                            )}
                            {unclaimedInGroup > 0 && (
                              <span className="rounded-full bg-fuchsia-500/25 px-2 py-0.5 text-[10px] font-black text-fuchsia-200 tabular-nums">
                                {unclaimedInGroup} Ready
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-[var(--text-secondary)] sm:text-xs">
                            {group.subtitle} · {group.rangeLabel} · {group.rakebackRange}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                          {group.id === 'prestige'
                            ? progress.prestigeLevel > 0
                              ? `★${progress.prestigeLevel}`
                              : '∞ Stars'
                            : `${unlockedInGroup}/${groupTiers.length}`}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-[var(--border)] bg-[var(--bg-canvas)]/45 p-3.5 sm:p-4">
                        {group.id === 'prestige' && (
                          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-yellow-300/35 bg-gradient-to-r from-yellow-400/12 via-fuchsia-500/10 to-transparent p-3.5">
                            <p className="min-w-0 flex-1 text-xs text-[var(--text-secondary)]">
                              Beyond Obsidian V (1B GC), every{' '}
                              <strong className="text-white">+1B GC</strong> unlocks the next{' '}
                              <strong className="text-yellow-200">Apex Prestige ★N</strong>: 25%
                              base uncapped rakeback, scaling Daily Reloads, and massive Level-Up
                              Chests forever.
                            </p>
                            <span className="shrink-0 rounded-xl border border-yellow-300/40 bg-yellow-300/10 px-2.5 py-1 font-mono text-[11px] font-black text-yellow-200">
                              NO CAP · ★∞
                            </span>
                          </div>
                        )}

                        <div
                          className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
                            groupTiers.length <= 3
                              ? 'md:grid-cols-3'
                              : groupTiers.length === 4
                                ? 'lg:grid-cols-4'
                                : 'lg:grid-cols-5'
                          }`}
                        >
                          {groupTiers.map((tier) => renderTierCard(tier))}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>

          {/* Compact Collapsible Milestone Badges & Trophy Relics */}
          <section className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--bg-panel)]">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setBadgesRelicsOpen((prev) => !prev)
              }}
              aria-expanded={badgesRelicsOpen}
              className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-4 text-left transition hover:bg-white/[0.02] sm:px-6"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]">
                  <Award className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-black text-white sm:text-lg">
                    Milestone Badges & Trophy Relics
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {masteryClaimedCount}/{MASTERY_BADGES.length} Emblems · {unlockedRelics.length}{' '}
                    Minted Relics
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {masteryReadyCount > 0 && (
                  <span className="rounded-full bg-[#00e701] px-2.5 py-0.5 font-mono text-[10px] font-black text-[#04180b]">
                    {masteryReadyCount} Ready
                  </span>
                )}
                <ChevronDown
                  className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${
                    badgesRelicsOpen ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </button>

            {badgesRelicsOpen && (
              <div className="space-y-6 border-t border-[var(--border)] p-4 sm:p-6">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {masteryCards.map(({ badge, progress: bp, claimed }) => {
                    const emblem = MASTERY_TIER_EMBLEM[badge.tier]
                    return (
                      <article
                        key={badge.id}
                        className={`flex min-w-0 flex-col justify-between rounded-2xl border p-3.5 ${
                          claimed
                            ? 'border-emerald-400/40 bg-emerald-500/5'
                            : bp.unlocked
                              ? 'border-[var(--accent-gold)]/65 bg-[var(--accent-gold)]/10'
                              : 'border-[var(--border)] bg-[var(--bg-canvas)]/85'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div
                              className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border bg-gradient-to-br ${emblem.ring} ${emblem.bg}`}
                            >
                              <MasteryBadgeIcon badge={badge} />
                            </div>
                            <span className="rounded-full bg-white/5 px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--text-secondary)]">
                              {claimed ? 'Claimed' : bp.unlocked ? 'Ready' : `${bp.pct}%`}
                            </span>
                          </div>
                          <h3 className="mt-2.5 text-sm font-black text-white">{badge.title}</h3>
                          <p className="mt-0.5 text-[11px] leading-4 text-[var(--text-secondary)]">
                            {badge.description}
                          </p>
                          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-panel)]">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${bp.pct}%`,
                                backgroundColor: claimed
                                  ? '#10b981'
                                  : bp.unlocked
                                    ? '#00e701'
                                    : badge.accentHex,
                              }}
                            />
                          </div>
                        </div>

                        <div className="mt-3">
                          {claimed ? (
                            <div className="flex items-center justify-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 py-1.5 text-xs font-black text-emerald-300">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Claimed
                            </div>
                          ) : bp.unlocked ? (
                            <button
                              type="button"
                              onClick={() => handleClaimBadge(badge)}
                              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#00e701] py-1.5 text-xs font-black text-[#04180b] hover:brightness-110"
                            >
                              <Gift className="h-3.5 w-3.5" />
                              Claim +{formatCompactGc(badge.rewardGc)}
                            </button>
                          ) : (
                            <Link
                              to={badge.playRoute}
                              className="flex w-full items-center justify-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] py-1.5 text-xs font-bold text-[var(--text-secondary)] hover:text-white"
                            >
                              {badge.playLabel} →
                            </Link>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>

                {/* Trophy Relics Grid */}
                {unlockedRelics.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-sm font-black uppercase tracking-wider text-[var(--accent-gold)]">
                      Minted Trophy Relics ({unlockedRelics.length})
                    </h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {unlockedRelics.slice(0, 9).map((relic) => {
                        const style = RELIC_TIER_STYLES[relic.tier]
                        return (
                          <article
                            key={relic.id}
                            className={`rounded-2xl border ${style.border} bg-gradient-to-br ${style.bg} p-3.5`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="rounded-full px-2 py-0.5 text-[10px] font-black uppercase"
                                style={{ backgroundColor: `${style.accent}22`, color: style.accent }}
                              >
                                {style.label}
                              </span>
                              <span className="font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
                                {formatMultiplier(relic.multiplier)}
                              </span>
                            </div>
                            <div className="mt-2.5 flex items-center gap-2.5">
                              <Trophy className="h-4 w-4 shrink-0" style={{ color: style.accent }} />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-black text-white">
                                  {relic.relicTitle}
                                </p>
                                <p className="truncate text-[11px] text-[var(--text-secondary)]">
                                  {relic.gameTitle} · +{formatCompactGc(relic.bonusGc)}
                                </p>
                              </div>
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ====================================================================
          TAB 2: SOLO BOSS CHAPTERS (8 MULTI-STAGE CAMPAIGNS)
          ==================================================================== */}
      {activeTab === 'chapters' && (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 rounded-3xl border border-fuchsia-400/25 bg-[radial-gradient(ellipse_at_top_right,rgba(244,114,182,0.14),transparent_55%),var(--bg-panel)] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="min-w-0 space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-fuchsia-300">
                <Swords className="h-3.5 w-3.5" />
                Solo Boss Campaign · 8 Chapters
              </div>
              <h2 className="text-xl font-black tracking-tight text-white">
                Conquer Solo Arenas & Unlock Exclusive Cosmetics
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Live progress evaluated from your session ledger. Total bounty pool:{' '}
                <strong className="font-mono text-[#00e701]">
                  +{formatCompactGc(totalBossPoolGc)}
                </strong>{' '}
                + 9 permanent cosmetic unlocks. Active Odds Mode:{' '}
                <strong className="uppercase text-sky-300">{oddsMode}</strong>.
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-xs font-black text-white tabular-nums">
                {claimedBossCount} / {SOLO_BOSS_CHAPTERS.length} Cleared
              </span>
              {readyBossCount > 0 && (
                <span className="rounded-xl bg-[#00e701] px-3 py-1.5 font-mono text-xs font-black text-[#04180b] tabular-nums">
                  {readyBossCount} Ready!
                </span>
              )}
            </div>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: `All (${bossChapters.length})` },
                { id: 'ready', label: `Ready (${readyBossCount})` },
                {
                  id: 'active',
                  label: `In Progress (${bossChapters.filter((c) => !c.ready && !c.claimed).length})`,
                },
                { id: 'claimed', label: `Conquered (${claimedBossCount})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  playSound('click')
                  setChapterFilter(pill.id)
                }}
                className={`rounded-xl border px-3 py-1.5 text-xs font-black transition ${
                  chapterFilter === pill.id
                    ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {filteredBossChapters.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-8 text-center text-xs text-[var(--text-secondary)]">
              No chapters match this filter yet. Switch back to <strong>All</strong> to view all 8
              solo campaigns.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {filteredBossChapters.map((item) => {
                const { chapter, stages, completedStages, totalStages, pct, ready, claimed } = item
                const boostedXp = Math.round(chapter.vipXpReward * prestigePerks.xpMultiplier)
                const cosmeticRewards = chapter.rewardCosmeticIds
                  .map((id) => getCosmeticById(id))
                  .filter((c): c is CosmeticItemDef => Boolean(c))

                return (
                  <article
                    key={chapter.id}
                    className={`flex min-w-0 flex-col justify-between rounded-3xl border p-4 transition sm:p-5 ${
                      claimed
                        ? 'border-emerald-400/40 bg-gradient-to-b from-emerald-500/8 to-[var(--bg-panel)]'
                        : ready
                          ? 'border-[#00e701]/70 bg-gradient-to-b from-[#00e701]/12 to-[var(--bg-panel)] shadow-[0_0_26px_rgba(0,231,1,0.16)]'
                          : 'border-[var(--border)] bg-[var(--bg-panel)]'
                    }`}
                  >
                    <div>
                      {/* Chapter Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-white/15"
                            style={{
                              background: `radial-gradient(circle at 30% 30%, ${chapter.accent}40, ${chapter.accent}12 75%)`,
                              borderColor: `${chapter.accent}55`,
                            }}
                          >
                            <BossChapterGlyph
                              chapterNumber={chapter.chapterNumber}
                              color={chapter.accent}
                            />
                          </div>
                          <div className="min-w-0">
                            <span
                              className="block truncate text-[10px] font-black uppercase tracking-[0.16em]"
                              style={{ color: chapter.accent }}
                            >
                              {chapter.categoryBadge}
                            </span>
                            <h3 className="truncate text-base font-black text-white">
                              {chapter.title}
                            </h3>
                          </div>
                        </div>

                        {claimed ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-black uppercase text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Conquered
                          </span>
                        ) : ready ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#00e701] px-2.5 py-1 text-[10px] font-black uppercase text-[#04180b]">
                            <Sparkles className="h-3 w-3" />
                            Ready
                          </span>
                        ) : (
                          <span className="shrink-0 rounded-full border border-white/10 bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[10px] font-black text-[var(--text-secondary)] tabular-nums">
                            {completedStages}/{totalStages} · {pct}%
                          </span>
                        )}
                      </div>

                      <p className="mt-2.5 text-xs leading-5 text-[var(--text-secondary)]">
                        {chapter.subtitle}
                      </p>

                      {/* Multi-Step Stages List */}
                      <div className="mt-3.5 space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3">
                        {stages.map((stage, idx) => (
                          <div key={stage.id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="flex min-w-0 items-center gap-1.5 font-bold text-slate-200">
                                {stage.completed ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#00e701]" />
                                ) : (
                                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-white/20 font-mono text-[9px] font-black text-[var(--text-muted)]">
                                    {idx + 1}
                                  </span>
                                )}
                                <span className="truncate">{stage.label}</span>
                              </span>
                              <span
                                className={`shrink-0 font-mono text-[10px] font-black tabular-nums ${
                                  stage.completed ? 'text-[#00e701]' : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {formatBossStageCounter(stage)}
                              </span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-panel)]">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${stage.pct}%`,
                                  backgroundColor: stage.completed ? '#00e701' : chapter.accent,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Reward Preview Strip */}
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-black tabular-nums">
                        <span className="rounded-lg border border-[#00e701]/35 bg-[#00e701]/10 px-2 py-1 text-[#00e701]">
                          +{formatCompactGc(chapter.rewardGc)}
                        </span>
                        <span className="rounded-lg border border-sky-400/35 bg-sky-500/10 px-2 py-1 text-sky-300">
                          +{boostedXp} VIP XP
                        </span>
                        {cosmeticRewards.map((cos) => (
                          <span
                            key={cos.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 py-1 font-sans text-[10px] font-bold text-white"
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: cos.swatchPrimary }}
                            />
                            {cos.name}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Action Footer */}
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      {claimed ? (
                        <>
                          <div className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs font-black text-emerald-300">
                            <CheckCircle2 className="h-4 w-4" />
                            Chapter Cleared
                          </div>
                          {cosmeticRewards.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleSelectTab('cosmetics')}
                              className="rounded-xl border border-white/15 bg-[var(--bg-canvas)] px-3 py-2.5 text-xs font-black text-white transition hover:border-white/35"
                            >
                              Wardrobe →
                            </button>
                          )}
                        </>
                      ) : ready ? (
                        <button
                          type="button"
                          onClick={() => handleClaimBossChapter(chapter.id)}
                          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#00e701] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_22px_rgba(0,231,1,0.3)] transition hover:brightness-110"
                        >
                          <Gift className="h-4 w-4 shrink-0" />
                          Claim +{formatCompactGc(chapter.rewardGc)}
                          {cosmeticRewards.length > 0 ? ` + ${cosmeticRewards[0].name}` : ''}
                        </button>
                      ) : (
                        <Link
                          to={chapter.playRoute}
                          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[var(--bg-canvas)] px-4 py-2.5 text-xs font-black text-white transition hover:border-[#00e701]/60 hover:text-[#00e701]"
                        >
                          <Gamepad2 className="h-4 w-4 shrink-0" />
                          {chapter.playLabel} →
                        </Link>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* ====================================================================
          TAB 3: GAME MASTERY (PER-GAME 5-STAR LADDER + MASTERY CRATES)
          ==================================================================== */}
      {activeTab === 'mastery' && (
        <section className="space-y-4">
          {/* Mastery Summary Header */}
          <div className="flex flex-col gap-3 rounded-3xl border border-sky-400/25 bg-[radial-gradient(ellipse_at_top_left,rgba(56,189,248,0.12),transparent_55%),var(--bg-panel)] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="min-w-0 space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-sky-300">
                <Star className="h-3.5 w-3.5" />
                Per-Game 5-Star Mastery Ladder
              </div>
              <h2 className="text-xl font-black tracking-tight text-white">
                Bronze ★1 → Silver ★2 → Gold ★3 → Platinum ★4 → Mythic ★5
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Climb stars on every game by stacking rounds or spiking high multipliers — unlock
                Mastery Crates worth up to <strong className="text-fuchsia-300">41K GC</strong> per
                title!
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
                ★ {masterySummary.totalStars} Total
              </span>
              <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs font-black text-fuchsia-300 tabular-nums">
                {masterySummary.mythicCount} Mythic
              </span>
              {masterySummary.claimableCrates > 0 && (
                <button
                  type="button"
                  onClick={handleClaimAllMasteryCrates}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#00e701] px-3.5 py-2 text-xs font-black text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.24)] transition hover:brightness-110"
                >
                  <Gift className="h-3.5 w-3.5 shrink-0" />
                  Claim All ({masterySummary.claimableCrates}) +
                  {formatCompactGc(masterySummary.claimableGc)}
                </button>
              )}
            </div>
          </div>

          {/* Search & Category Filter Toolbar */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative min-w-0 flex-1 lg:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="search"
                value={masteryQuery}
                onChange={(e) => setMasteryQuery(e.target.value)}
                placeholder="Search games…"
                aria-label="Search game mastery list"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] py-2 pl-9 pr-3 text-xs font-bold text-white outline-none placeholder:text-[var(--text-muted)] focus:border-sky-400/60"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'claimable', label: `Crates (${masterySummary.claimableCrates})` },
                  { id: 'slots', label: 'Slots' },
                  { id: 'originals', label: 'Originals' },
                  { id: 'tables', label: 'Tables' },
                  { id: 'arcade', label: 'Arcade' },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setMasteryFilter(chip.id)
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-black transition ${
                    masteryFilter === chip.id
                      ? 'border-sky-400/60 bg-sky-400/15 text-sky-200'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  {chip.label}
                </button>
              ))}

              {playedMastery.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setShowAllCatalogGames((prev) => !prev)
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${
                    showAllCatalogGames
                      ? 'border-fuchsia-400/60 bg-fuchsia-400/15 text-fuchsia-200'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-white'
                  }`}
                >
                  {showAllCatalogGames ? 'Showing Full Catalog' : 'Show Full Catalog'}
                </button>
              )}
            </div>
          </div>

          {/* Per-Game 5-Star Grid */}
          {filteredMasteryEntries.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-8 text-center text-xs text-[var(--text-secondary)]">
              No games match that filter. Try clearing your search or toggling{' '}
              <strong>Show Full Catalog</strong>.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredMasteryEntries.map((entry) => {
                const nextUnclaimedTier = GAME_MASTERY_TIERS.find(
                  (t) =>
                    entry.starRank >= t.star &&
                    !claimedMasterySet.has(makeMasteryCrateId(entry.slug, t.star)),
                )
                const claimedForGame = entry.unlockedCrateIds.filter((id) =>
                  claimedMasterySet.has(id),
                ).length

                return (
                  <article
                    key={entry.slug}
                    className={`flex min-w-0 flex-col justify-between rounded-2xl border p-4 transition ${
                      nextUnclaimedTier
                        ? 'border-[#00e701]/65 bg-gradient-to-b from-[#00e701]/10 to-[var(--bg-panel)] shadow-[0_0_20px_rgba(0,231,1,0.12)]'
                        : 'border-[var(--border)] bg-[var(--bg-panel)]'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: entry.accent }}
                            />
                            <h3 className="truncate text-sm font-black text-white">
                              {entry.title}
                            </h3>
                          </div>
                          <span className="mt-0.5 inline-block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            {entry.category}
                          </span>
                        </div>

                        <span
                          className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-black uppercase"
                          style={{
                            borderColor: `${entry.rankAccent}55`,
                            backgroundColor: `${entry.rankAccent}1a`,
                            color: entry.rankAccent,
                          }}
                        >
                          {entry.rankLabel}
                        </span>
                      </div>

                      {/* 5-Star Visual Rank Bar */}
                      <div className="mt-2.5 flex items-center gap-1" aria-label={`${entry.starRank} out of 5 mastery stars`}>
                        {[1, 2, 3, 4, 5].map((idx) => {
                          const earned = idx <= entry.starRank
                          return (
                            <Star
                              key={idx}
                              className={`h-4 w-4 ${earned ? 'fill-current' : ''}`}
                              style={{
                                color: earned ? entry.rankAccent : 'rgba(148,163,184,0.28)',
                              }}
                            />
                          )
                        })}
                        {claimedForGame > 0 && (
                          <span className="ml-auto font-mono text-[10px] font-bold text-emerald-300 tabular-nums">
                            {claimedForGame}/5 Crates
                          </span>
                        )}
                      </div>

                      {/* 3 Telemetry Chips */}
                      <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2 text-center">
                        <div className="min-w-0">
                          <span className="block text-[9px] font-bold uppercase text-[var(--text-muted)]">
                            Rounds
                          </span>
                          <strong className="block truncate font-mono text-xs font-black text-white tabular-nums">
                            {entry.roundsPlayed}
                          </strong>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[9px] font-bold uppercase text-[var(--text-muted)]">
                            Best ×
                          </span>
                          <strong className="block truncate font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
                            {entry.personalBestMult > 0
                              ? formatMultiplier(entry.personalBestMult)
                              : '—'}
                          </strong>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[9px] font-bold uppercase text-[var(--text-muted)]">
                            Net ROI
                          </span>
                          <strong
                            className={`block truncate font-mono text-xs font-black tabular-nums ${
                              entry.netRoiPct >= 0 ? 'text-[#00e701]' : 'text-rose-400'
                            }`}
                          >
                            {entry.roundsPlayed > 0
                              ? `${entry.netRoiPct >= 0 ? '+' : ''}${entry.netRoiPct.toFixed(1)}%`
                              : '—'}
                          </strong>
                        </div>
                      </div>

                      {/* Next Star Milestone Bar */}
                      <div className="mt-3">
                        <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-bold">
                          <span className="truncate text-[var(--text-muted)]">
                            {entry.nextTier
                              ? `Next: ${entry.nextTier.label} (${entry.nextTier.minRounds} rds)`
                              : 'Max Mythic ★5 Mastered!'}
                          </span>
                          <span className="shrink-0 font-mono text-slate-200 tabular-nums">
                            {entry.progressPct}%
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${entry.progressPct}%`,
                              backgroundColor: entry.nextTier
                                ? entry.nextTier.accent
                                : '#e879f9',
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="mt-3.5">
                      {nextUnclaimedTier ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleClaimMasteryCrate(
                              entry.slug,
                              entry.title,
                              nextUnclaimedTier.star,
                            )
                          }
                          className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#00e701] px-3 py-2 text-xs font-black text-[#04180b] transition hover:brightness-110"
                        >
                          <Gift className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            Claim {nextUnclaimedTier.shortLabel} Crate (+
                            {formatCompactGc(nextUnclaimedTier.crateRewardGc)})
                          </span>
                        </button>
                      ) : (
                        <Link
                          to={entry.route}
                          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
                        >
                          <Gamepad2 className="h-3.5 w-3.5 shrink-0" />
                          Play {entry.title} →
                        </Link>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* ====================================================================
          TAB 4: COSMETICS & PRESTIGE ASCENSION ALTAR
          ==================================================================== */}
      {activeTab === 'cosmetics' && (
        <div className="space-y-6">
          {/* Live Solo Loadout Preview Stage */}
          <section className="rounded-3xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-lg sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-sky-300">
                  <Palette className="h-3.5 w-3.5" />
                  Live Cosmetic Loadout Preview
                </div>
                <h2 className="mt-0.5 text-lg font-black text-white sm:text-xl">
                  Personalize Your Solo Casino Floor
                </h2>
              </div>
              <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-xs font-black text-white tabular-nums">
                {unlockedCosmeticCount} / {COSMETIC_CATALOG.length} Unlocked
              </span>
            </div>

            {/* Miniature Live Preview Card */}
            <div
              className="mt-4 overflow-hidden rounded-2xl border p-4 transition-all duration-300 sm:p-5"
              style={{
                borderColor: equippedCabinet.swatchPrimary,
                background: `${equippedAura.heroAuraBg ?? ''}, linear-gradient(145deg, ${equippedFelt.swatchPrimary} 0%, ${equippedFelt.swatchSecondary} 100%)`,
                boxShadow: `0 0 28px ${equippedCabinet.swatchGlow}, inset 0 0 28px ${equippedFelt.swatchGlow}`,
              }}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border bg-black/40"
                    style={{ borderColor: equippedCabinet.swatchPrimary }}
                  >
                    <PrestigeCrestGlyph
                      icon={prestigePerks.crestIcon}
                      color={prestigePerks.crestAccent}
                      className="h-5 w-5"
                    />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-white sm:text-base">
                      {progress.current.name} · LV {level.toLocaleString('en-US')}
                    </p>
                    <p className="truncate text-xs text-white/80">
                      {prestigePerks.label} · {prestigePerks.crestName}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[10px] font-black uppercase">
                  <span
                    className="rounded-full border bg-black/45 px-2.5 py-1 text-white"
                    style={{ borderColor: equippedCabinet.swatchPrimary }}
                  >
                    Glow: {equippedCabinet.name}
                  </span>
                  <span
                    className="rounded-full border bg-black/45 px-2.5 py-1 text-white"
                    style={{ borderColor: equippedFelt.cssVars['--gampo-felt-trim'] }}
                  >
                    Felt: {equippedFelt.name}
                  </span>
                  <span
                    className="rounded-full border bg-black/45 px-2.5 py-1 text-white"
                    style={{
                      borderColor:
                        equippedAura.id === 'none'
                          ? 'rgba(255,255,255,0.2)'
                          : equippedAura.swatchPrimary,
                    }}
                  >
                    Aura: {equippedAura.name}
                  </span>
                </div>
              </div>
            </div>

            {/* 3 Cosmetic Wardrobe Categories */}
            <div className="mt-6 space-y-6">
              {renderCosmeticSection(
                'Cabinet Glow Themes',
                'Applies --gampo-accent-theme & rail glow across your solo UI.',
                'cabinetGlow',
                equippedCosmetics.cabinetGlow,
              )}
              {renderCosmeticSection(
                'Table Felt Skins',
                'Applies --gampo-felt-theme & baize accents for high-limit table immersion.',
                'tableFelt',
                equippedCosmetics.tableFelt,
              )}
              {renderCosmeticSection(
                'Profile Header Auras',
                'Applies --gampo-aura-theme & sovereign canopy radiance to your VIP banner.',
                'profileAura',
                equippedCosmetics.profileAura,
              )}
            </div>
          </section>

          {/* Prestige Ascension Altar */}
          <section className="rounded-3xl border border-amber-300/40 bg-[radial-gradient(ellipse_at_top_right,rgba(253,224,71,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(192,132,252,0.12),transparent_55%),var(--bg-panel)] p-4 shadow-xl sm:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border bg-[var(--bg-canvas)]"
                  style={{
                    borderColor: `${prestigePerks.crestAccent}66`,
                    boxShadow: `0 0 22px ${prestigePerks.crestAccent}33`,
                  }}
                >
                  <PrestigeCrestGlyph
                    icon={prestigePerks.crestIcon}
                    color={prestigePerks.crestAccent}
                    className="h-6 w-6"
                  />
                </span>
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-yellow-200">
                    <Sparkles className="h-3.5 w-3.5" />
                    Prestige Ascension Altar (Prestige I → ∞)
                  </div>
                  <h2 className="mt-0.5 text-xl font-black tracking-tight text-white">
                    {prestigePerks.label} · {prestigePerks.crestName}
                  </h2>
                  <p className="mt-1 max-w-2xl text-xs leading-5 text-[var(--text-secondary)]">
                    Each Ascension permanently grants{' '}
                    <strong className="text-sky-300">+5% Bonus VIP XP Multiplier</strong>,{' '}
                    <strong className="text-[#00e701]">+2% Rakeback Vault Boost</strong>, a higher
                    Prestige Crest Emblem, and an instant Prestige Tribute GC chest.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs sm:flex sm:shrink-0">
                <div className="rounded-2xl border border-sky-400/35 bg-[var(--bg-canvas)] px-3.5 py-2.5">
                  <span className="block text-[10px] font-bold uppercase text-sky-300">
                    XP Multiplier
                  </span>
                  <strong className="font-mono text-lg font-black text-white tabular-nums">
                    {prestigePerks.xpMultiplier.toFixed(2)}×
                  </strong>
                </div>
                <div className="rounded-2xl border border-[#00e701]/35 bg-[var(--bg-canvas)] px-3.5 py-2.5">
                  <span className="block text-[10px] font-bold uppercase text-[#00e701]">
                    Rakeback Boost
                  </span>
                  <strong className="font-mono text-lg font-black text-[#00e701] tabular-nums">
                    +{prestigePerks.rakebackBoostPct}%
                  </strong>
                </div>
              </div>
            </div>

            {/* Perk Diff + Eligibility Card */}
            <div className="mt-5 grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-white">
                    Next Rank: {prestigeEval.requirement.nextLabel}
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
                      prestigeEval.canAscend
                        ? 'bg-[#00e701] text-[#04180b]'
                        : 'bg-white/10 text-[var(--text-muted)]'
                    }`}
                  >
                    {prestigeEval.canAscend ? 'Eligible Now' : `${prestigeEval.progressPct}%`}
                  </span>
                </div>

                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Requirement: <strong className="text-white">{prestigeEval.requirement.tierHint}</strong>
                </p>

                <div className="mt-3 space-y-2 text-[11px]">
                  <div>
                    <div className="mb-1 flex items-center justify-between font-mono tabular-nums">
                      <span className="text-[var(--text-muted)]">VIP Volume Path</span>
                      <span className="font-bold text-white">
                        {formatCompactGc(prestigeEval.effectiveVolumeGc)} /{' '}
                        {formatCompactGc(prestigeEval.requirement.minWagered)}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-panel)]">
                      <div
                        className="h-full rounded-full bg-[#00e701]"
                        style={{ width: `${prestigeEval.volumePct}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between font-mono tabular-nums">
                      <span className="text-[var(--text-muted)]">OR Account Level Path</span>
                      <span className="font-bold text-white">
                        LV {prestigeEval.currentLevel.toLocaleString('en-US')} / LV{' '}
                        {prestigeEval.requirement.minLevel.toLocaleString('en-US')}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-panel)]">
                      <div
                        className="h-full rounded-full bg-sky-400"
                        style={{ width: `${prestigeEval.levelPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Non-Destructive Guarantee */}
                <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-200">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#00e701]" />
                  <span>
                    <strong>100% Non-Destructive:</strong> Keeps ALL Lifetime Wagered, Mastery
                    Stars, Career Stats, Trophy Relics, Vault Balance, and Unlocked Cosmetics
                    intact!
                  </span>
                </div>
              </div>

              {/* Exact Permanent Perks Preview + Confirm */}
              <div className="flex flex-col justify-between rounded-2xl border border-amber-300/30 bg-[var(--bg-canvas)]/90 p-4">
                <div>
                  <h3 className="text-sm font-black text-yellow-200">
                    Permanent Perks Unlocked at {prestigeEval.requirement.nextLabel}
                  </h3>
                  <div className="mt-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2">
                      <span className="text-[var(--text-secondary)]">Bonus VIP XP Multiplier</span>
                      <span className="font-mono font-black text-sky-300 tabular-nums">
                        {prestigeEval.currentPerks.xpMultiplier.toFixed(2)}× →{' '}
                        {prestigeEval.nextPerks.xpMultiplier.toFixed(2)}×
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2">
                      <span className="text-[var(--text-secondary)]">Rakeback Vault Boost</span>
                      <span className="font-mono font-black text-[#00e701] tabular-nums">
                        +{prestigeEval.currentPerks.rakebackBoostPct}% → +
                        {prestigeEval.nextPerks.rakebackBoostPct}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2">
                      <span className="text-[var(--text-secondary)]">Prestige Crest Emblem</span>
                      <span
                        className="truncate font-black"
                        style={{ color: prestigeEval.nextPerks.crestAccent }}
                      >
                        {prestigeEval.nextPerks.crestName}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2">
                      <span className="text-[var(--text-secondary)]">Instant Ascension Tribute</span>
                      <span className="font-mono font-black text-[var(--accent-gold)] tabular-nums">
                        +{formatCompactGc(prestigeEval.requirement.tributeGc)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4">
                  {!confirmAscend ? (
                    <button
                      type="button"
                      disabled={!prestigeEval.canAscend}
                      onClick={() => {
                        playSound('click')
                        triggerHaptic('tap')
                        setConfirmAscend(true)
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#fde047] via-[#f5c451] to-[#c084fc] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-[#0f172a] shadow-[0_0_24px_rgba(253,224,71,0.24)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Sparkles className="h-4 w-4 shrink-0" />
                      {prestigeEval.canAscend
                        ? `Ascend to ${prestigeEval.requirement.nextLabel}`
                        : `Unlock at ${prestigeEval.requirement.tierHint}`}
                    </button>
                  ) : (
                    <div className="space-y-2 rounded-xl border border-yellow-300/50 bg-yellow-400/10 p-3">
                      <p className="text-[11px] font-bold text-yellow-100">
                        Confirm permanent Ascension to{' '}
                        <strong>{prestigeEval.requirement.nextLabel}</strong>? Your stats, wagered
                        volume, mastery stars, and cosmetics stay 100% intact.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={handleConfirmPrestigeAscend}
                          className="rounded-xl bg-[#00e701] px-3 py-2 text-xs font-black uppercase text-[#04180b] hover:brightness-110"
                        >
                          Confirm Ascend
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            playSound('click')
                            setConfirmAscend(false)
                          }}
                          className="rounded-xl border border-white/15 bg-[var(--bg-panel)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Virtual GC Floor Note */}
      <div className="flex items-start gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-3.5 text-xs text-[var(--text-secondary)] sm:items-center sm:p-4">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#00e701] sm:mt-0" />
        <span>
          All VIP tiers, Prestige Ascensions, Solo Boss Chapters, Mastery Crates, Cosmetic Themes,
          and GC Safe transfers run on Virtual GC with instant zero-fee settlement.
        </span>
      </div>
    </main>
  )
}
