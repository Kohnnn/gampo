import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Archive,
  Clock,
  Crown,
  Download,
  Flame,
  Gift,
  Layers3,
  Lock,
  Music,
  Package,
  Palette,
  Radio,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  Target,
  TrendingUp,
  Trophy,
  Vibrate,
  Volume2,
  VolumeX,
  X,
  type LucideIcon,
} from 'lucide-react'
import { GAME_CATALOG, catalogBySlug, type CatalogEntry } from '../core/catalog'
import {
  JUKEBOX_MOODS,
  audioEngine,
  getCurrentStudioTrack,
  getJukeboxMood,
  playSound,
  setJukeboxMood,
  setMusicEnabled,
  subscribeAudioMix,
  type JukeboxMoodId,
} from '../core/audio'
import { openStudioJukebox } from './StudioJukeboxModal'
import {
  dailyVaultStore,
  hasAnyDailyRewardReady,
  useDailyVaultStore,
} from '../core/dailyVaultStore'
import { formatMultiplier, round2 } from '../core/format'
import { triggerHaptic, useHapticsStore } from '../core/haptics'
import { getOddsModeConfig, oddsModeStore } from '../core/oddsModeStore'
import { getProfileAvatarById, useProfileStore } from '../core/profileStore'
import {
  ALL_MISSIONS,
  evaluateMissionProgress,
  formatCompactGc,
  getVipTierForWagered,
  isMissionClaimed,
  isPracticeRainReady,
  progressionStore,
} from '../core/progressionStore'
import { useStreamHypeStore } from '../core/streamHypeStore'
import {
  CASINO_SKIN_CATALOG,
  isCasinoSkinUnlocked,
  walletStore,
  type AppSkin,
} from '../core/walletStore'
import { SprintRaceCompactCard } from './SprintRaceHud'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const JUKEBOX_SHORT_LABELS: Record<JukeboxMoodId, string> = {
  auto: 'Auto',
  lounge: 'Lounge',
  arcade: 'Arcade',
  anime: 'Anime',
  jazz: 'Jazz',
  silent: 'SFX Only',
}

const SKIN_SHORT_LABELS: Record<AppSkin, string> = {
  gampo: 'GamPo',
  'obsidian-gold': 'Obsidian Gold',
  'sakura-neon': 'Sakura Neon',
  'emerald-monte': 'Emerald Monte',
  'cyber-violet': 'Cyber Violet',
}

export const MOBILE_BROWSE_OPEN_EVENT = 'gampo:open-mobile-browse'

export function openMobileBrowseSheet(): void {
  if (typeof document === 'undefined') return
  document.dispatchEvent(new CustomEvent(MOBILE_BROWSE_OPEN_EVENT))
}

export interface MobileBrowseSheetProps {
  open?: boolean
  onClose?: () => void
}

interface HubDestination {
  id: string
  title: string
  subtitle: string
  route: string
  keywords: string
  icon: LucideIcon
  accent: string
}

const HUB_DESTINATIONS: readonly HubDestination[] = [
  {
    id: 'profile-passport',
    title: 'Profile Passport',
    subtitle: 'Player handle, avatar, stats & trophies',
    route: '/profile',
    keywords: 'profile passport avatar handle stats trophies achievements',
    icon: Crown,
    accent: '#f5c451',
  },
  {
    id: 'sportsbook',
    title: 'Sportsbook',
    subtitle: 'Live odds, parlays & in-play markets',
    route: '/sportsbook',
    keywords: 'sports soccer basketball tennis esports odds parlay bet slip',
    icon: Trophy,
    accent: '#ffdf1a',
  },
  {
    id: 'vip-hub',
    title: 'VIP RPG Hub',
    subtitle: 'Tiers, rakeback, vault drops & relics',
    route: '/vip',
    keywords: 'vip rpg club rank prestige vault rakeback rewards',
    icon: Crown,
    accent: '#f5c451',
  },
  {
    id: 'live-challenges',
    title: 'Live Challenges',
    subtitle: 'Daily, weekly & multiplier quests',
    route: '/missions',
    keywords: 'missions quests challenges rewards claim bounties',
    icon: Target,
    accent: '#00e701',
  },
  {
    id: 'flex-vault',
    title: 'Hit Flex Vault',
    subtitle: 'Pinned big wins & session activity ledger',
    route: '/activity',
    keywords: 'activity flex vault history hits replays ledger',
    icon: Archive,
    accent: '#38bdf8',
  },
  {
    id: 'settings',
    title: 'Settings',
    subtitle: 'Audio, motion, odds mode & preferences',
    route: '/settings',
    keywords: 'settings preferences audio sound motion theme haptics',
    icon: Settings,
    accent: '#b6c2d2',
  },
  {
    id: 'fairness',
    title: 'Fairness',
    subtitle: 'Provably fair seed & roll verifier',
    route: '/verify',
    keywords: 'fairness verify provable seed hash rng audit',
    icon: ShieldCheck,
    accent: '#34d399',
  },
]

const STARTER_QUICK_SLUGS = [
  'celestial-princess',
  'crash',
  'mines',
  'pulse-markets',
  'blackjack',
  'plinko',
] as const

function formatCompactNetGc(net: number): string {
  const rounded = round2(net)
  const prefix = rounded > 0 ? '+' : rounded < 0 ? '-' : ''
  const abs = Math.abs(rounded)
  if (abs >= 10_000) {
    return `${prefix}${formatCompactGc(abs)}`
  }
  return `${prefix}${abs.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 1,
    maximumFractionDigits: 1,
  })} GC`
}

export function MobileBrowseSheet({ open: controlledOpen, onClose }: MobileBrowseSheetProps) {
  const navigate = useNavigate()
  const location = useLocation()

  const isControlled = controlledOpen !== undefined
  const [internalOpen, setInternalOpen] = useState(false)
  const isOpen = isControlled ? controlledOpen : internalOpen

  const [query, setQuery] = useState('')
  const searchInputRef = useRef<HTMLInputElement>(null)
  const lastRouteKeyRef = useRef(`${location.pathname}${location.search}${location.hash}`)

  const favorites = walletStore((s) => s.favorites)
  const recentlyPlayed = walletStore((s) => s.recentlyPlayed)
  const balance = walletStore((s) => s.balance)
  const totalWagered = walletStore((s) => s.totalWagered)
  const casesOpenedCount = walletStore((s) => s.casesOpenedCount)
  const history = walletStore((s) => s.history)
  const flexVaultCount = walletStore((s) => s.flexVaultHits.length)
  const soundMuted = walletStore((s) => s.soundMuted)
  const bgmEnabled = walletStore((s) => s.bgmEnabled)
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const activeSkin = walletStore((s) => s.skin)
  const level = walletStore((s) => s.level)
  const setSkin = walletStore((s) => s.setSkin)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)

  const dailyLastClaimDate = useDailyVaultStore((s) => s.lastClaimDate)
  const dailyLastWheelDate = useDailyVaultStore((s) => s.lastWheelDate)
  const dailyVaultReady = hasAnyDailyRewardReady({
    lastClaimDate: dailyLastClaimDate,
    lastWheelDate: dailyLastWheelDate,
  })

  const [jukeboxMood, setLocalJukeboxMood] = useState<JukeboxMoodId>(() => getJukeboxMood())
  const [currentStudioTrack, setCurrentStudioTrack] = useState(() => getCurrentStudioTrack())
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [installTipVisible, setInstallTipVisible] = useState(false)
  const [installDone, setInstallDone] = useState(false)

  const bonusVipXp = progressionStore((s) => s.bonusVipXp)
  const lastPracticeRainAt = progressionStore((s) => s.lastPracticeRainAt)
  const claimedMissions = progressionStore((s) => s.claimedMissions)
  const claimedWeeklyMissions = progressionStore((s) => s.claimedWeeklyMissions)
  const claimedLifetimeMissions = progressionStore((s) => s.claimedLifetimeMissions)
  const totalStreakClaims = progressionStore((s) => s.totalStreakClaims)
  const unlockedRelicsCount = progressionStore((s) => s.unlockedRelics.length)

  const hapticsEnabled = useHapticsStore((s) => s.enabled)
  const toggleHaptics = useHapticsStore((s) => s.toggle)

  const streamMode = useStreamHypeStore((s) => s.streamMode)
  const hypeLevel = useStreamHypeStore((s) => s.hypeLevel)
  const sessionStartBalance = useStreamHypeStore((s) => s.sessionStartBalance)
  const sessionPeakMult = useStreamHypeStore((s) => s.sessionPeakMult)
  const sessionStreak = useStreamHypeStore((s) => s.sessionStreak)
  const toggleStreamMode = useStreamHypeStore((s) => s.toggleStreamMode)

  const oddsMode = oddsModeStore((s) => s.mode)
  const cycleOddsMode = oddsModeStore((s) => s.cycleMode)
  const activeOddsConfig = getOddsModeConfig(oddsMode)

  const displayName = useProfileStore((s) => s.displayName)
  const avatarId = useProfileStore((s) => s.avatarId)
  const bioTag = useProfileStore((s) => s.bioTag)
  const profileAvatar = useMemo(() => getProfileAvatarById(avatarId), [avatarId])

  const closeSheet = useCallback(() => {
    if (!isControlled) {
      setInternalOpen(false)
    }
    setQuery('')
    onClose?.()
  }, [isControlled, onClose])

  // Open via custom event on document or window
  useEffect(() => {
    const handleOpenEvent = () => {
      if (!isControlled) {
        setInternalOpen(true)
      }
    }
    document.addEventListener(MOBILE_BROWSE_OPEN_EVENT, handleOpenEvent)
    window.addEventListener(MOBILE_BROWSE_OPEN_EVENT, handleOpenEvent)
    return () => {
      document.removeEventListener(MOBILE_BROWSE_OPEN_EVENT, handleOpenEvent)
      window.removeEventListener(MOBILE_BROWSE_OPEN_EVENT, handleOpenEvent)
    }
  }, [isControlled])

  // Sync jukebox mood & active track when sheet opens or mix changes
  useEffect(() => {
    const sync = () => {
      setLocalJukeboxMood(getJukeboxMood())
      setCurrentStudioTrack(getCurrentStudioTrack())
    }
    if (isOpen) {
      sync()
    }
    return subscribeAudioMix(sync)
  }, [isOpen])

  // Listen cleanly for PWA beforeinstallprompt without ever auto-popping
  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault()
      setDeferredInstallPrompt(event as BeforeInstallPromptEvent)
    }
    const handleAppInstalled = () => {
      setDeferredInstallPrompt(null)
      setInstallDone(true)
      setInstallTipVisible(false)
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    window.addEventListener('appinstalled', handleAppInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  // Auto-close on route navigation
  useEffect(() => {
    const routeKey = `${location.pathname}${location.search}${location.hash}`
    if (routeKey !== lastRouteKeyRef.current) {
      lastRouteKeyRef.current = routeKey
      if (isOpen) {
        closeSheet()
      }
    }
  }, [location.pathname, location.search, location.hash, isOpen, closeSheet])

  // Escape key & scroll lock while open
  useEffect(() => {
    if (!isOpen) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeSheet()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, closeSheet])

  const sessionNet = useMemo(
    () => round2(balance - sessionStartBalance),
    [balance, sessionStartBalance],
  )

  const activeVipTier = useMemo(
    () => getVipTierForWagered(totalWagered, bonusVipXp),
    [totalWagered, bonusVipXp],
  )

  const { readyMissionCount, rainReady } = useMemo(() => {
    const now = Date.now()
    const claimState = {
      claimedMissions,
      claimedWeeklyMissions,
      claimedLifetimeMissions,
    }
    const evalCtx = {
      casesOpenedCount,
      totalWagered,
      totalStreakClaims,
      unlockedRelicsCount,
    }
    let count = 0
    for (const mission of ALL_MISSIONS) {
      if (isMissionClaimed(mission.track, mission.id, claimState, now)) continue
      const progress = evaluateMissionProgress(mission, history, now, evalCtx)
      if (progress.ready) count += 1
    }
    return {
      readyMissionCount: count,
      rainReady: isPracticeRainReady(lastPracticeRainAt, now),
    }
  }, [
    history,
    casesOpenedCount,
    totalWagered,
    claimedMissions,
    claimedWeeklyMissions,
    claimedLifetimeMissions,
    totalStreakClaims,
    unlockedRelicsCount,
    lastPracticeRainAt,
  ])

  const categoryCounts = useMemo(() => {
    let slots = 0
    let originals = 0
    let liveTables = 0
    for (const entry of GAME_CATALOG) {
      if (entry.category === 'slots') slots += 1
      else if (entry.category === 'originals') originals += 1
      else if (entry.category === 'tables' || entry.category === 'arcade') liveTables += 1
    }
    return { slots, originals, liveTables }
  }, [])

  const continueChips = useMemo(() => {
    const combined = [...new Set([...favorites, ...recentlyPlayed])]
    const items: Array<{ game: CatalogEntry; kind: 'fav' | 'recent' | 'featured' }> = []
    for (const slug of combined) {
      const game = catalogBySlug[slug]
      if (!game) continue
      items.push({
        game,
        kind: favorites.includes(slug) ? 'fav' : 'recent',
      })
      if (items.length >= 10) break
    }
    if (items.length > 0) return items
    return STARTER_QUICK_SLUGS.map((slug) => catalogBySlug[slug])
      .filter((entry): entry is CatalogEntry => Boolean(entry))
      .map((game) => ({ game, kind: 'featured' as const }))
  }, [favorites, recentlyPlayed])

  const trimmedQuery = query.trim().toLowerCase()

  const filteredHubs = useMemo(() => {
    if (!trimmedQuery) return []
    return HUB_DESTINATIONS.filter((hub) =>
      `${hub.title} ${hub.subtitle} ${hub.keywords}`.toLowerCase().includes(trimmedQuery),
    )
  }, [trimmedQuery])

  const filteredGames = useMemo(() => {
    if (!trimmedQuery) return []
    return GAME_CATALOG.filter((game) =>
      `${game.title} ${game.subtitle} ${game.category} ${game.engine} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(trimmedQuery),
    ).slice(0, 18)
  }, [trimmedQuery])

  const handleNavigate = (route: string) => {
    playSound('click')
    triggerHaptic('tap')
    closeSheet()
    navigate(route)
  }

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    if (filteredHubs.length > 0) {
      event.preventDefault()
      handleNavigate(filteredHubs[0].route)
    } else if (filteredGames.length > 0) {
      event.preventDefault()
      handleNavigate(filteredGames[0].route)
    }
  }

  const handleToggleHaptics = () => {
    const nextEnabled = !hapticsEnabled
    toggleHaptics()
    playSound('click')
    if (nextEnabled) {
      triggerHaptic('tap')
    }
  }

  const handleToggleStream = () => {
    playSound('click')
    triggerHaptic('tap')
    toggleStreamMode()
  }

  const handleToggleAudio = () => {
    const nextMuted = !soundMuted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
    triggerHaptic('tap')
    if (!nextMuted) playSound('click')
  }

  const handleCycleOdds = () => {
    cycleOddsMode()
    playSound('click')
    triggerHaptic('tap')
  }

  const handleSelectJukeboxMood = (mood: JukeboxMoodId) => {
    playSound('click')
    triggerHaptic('tap')
    if (mood !== 'silent' && !bgmEnabled) {
      setMusicEnabled(true)
    }
    setJukeboxMood(mood)
    setLocalJukeboxMood(mood)
  }

  const handleSelectSkin = (skinId: AppSkin, unlocked: boolean) => {
    if (!unlocked) {
      playSound('click')
      return
    }
    setSkin(skinId)
    playSound('chip')
    triggerHaptic('tap')
  }

  const handleInstallPwa = async () => {
    playSound('click')
    triggerHaptic('tap')
    if (deferredInstallPrompt) {
      try {
        await deferredInstallPrompt.prompt()
        const choice = await deferredInstallPrompt.userChoice
        if (choice.outcome === 'accepted') {
          setInstallDone(true)
        }
      } catch {
        setInstallTipVisible(true)
      } finally {
        setDeferredInstallPrompt(null)
      }
      return
    }
    setInstallTipVisible((prev) => !prev)
  }

  const categoryTiles = useMemo(
    () => [
      {
        id: 'slots',
        label: 'Slots',
        sublabel: `${categoryCounts.slots} titles`,
        route: '/slots-lobby',
        icon: Layers3,
        accent: '#f5c451',
        badge: null as string | null,
        wide: false,
      },
      {
        id: 'originals',
        label: 'Originals',
        sublabel: `${categoryCounts.originals} instant`,
        route: '/originals',
        icon: Sparkles,
        accent: '#00e701',
        badge: null as string | null,
        wide: false,
      },
      {
        id: 'markets',
        label: 'Live Markets',
        sublabel: '5m & 1000× perp',
        route: '/pulse-markets',
        icon: TrendingUp,
        accent: '#22d3ee',
        badge: 'LIVE',
        wide: false,
      },
      {
        id: 'sportsbook',
        label: 'Sportsbook',
        sublabel: 'In-play & parlays',
        route: '/sportsbook',
        icon: Trophy,
        accent: '#ffdf1a',
        badge: null as string | null,
        wide: false,
      },
      {
        id: 'live-tables',
        label: 'Live & Tables',
        sublabel: `${categoryCounts.liveTables} studios`,
        route: '/live',
        icon: Radio,
        accent: '#fb7185',
        badge: null as string | null,
        wide: false,
      },
      {
        id: 'cs2',
        label: 'CS2 Arena',
        sublabel: 'Cases · Upgrader',
        route: '/cases',
        icon: Package,
        accent: '#fb923c',
        badge: null as string | null,
        wide: false,
      },
      {
        id: 'vip',
        label: 'VIP RPG',
        sublabel: activeVipTier.name,
        route: '/vip',
        icon: Crown,
        accent: activeVipTier.accent,
        badge: rainReady ? 'DROP' : null,
        wide: false,
      },
      {
        id: 'challenges',
        label: 'Challenges',
        sublabel: readyMissionCount > 0 ? `${readyMissionCount} ready to claim` : 'Daily & weekly',
        route: '/missions',
        icon: Target,
        accent: '#34d399',
        badge: readyMissionCount > 0 ? `${readyMissionCount}` : null,
        wide: false,
      },
      {
        id: 'flex-vault',
        label: 'Flex Vault',
        sublabel:
          flexVaultCount > 0
            ? `${flexVaultCount} pinned replay${flexVaultCount === 1 ? '' : 's'} & ledger`
            : 'Pinned big wins & session activity',
        route: '/activity',
        icon: Archive,
        accent: '#38bdf8',
        badge: flexVaultCount > 0 ? `${flexVaultCount}` : null,
        wide: true,
      },
    ],
    [categoryCounts, activeVipTier, rainReady, readyMissionCount, flexVaultCount],
  )

  const netToneClass =
    sessionNet > 0
      ? 'text-[#00e701]'
      : sessionNet < 0
        ? 'text-rose-400'
        : 'text-[var(--text-secondary)]'

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="mobile-browse-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Browse games and quick settings"
          initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.06 : 0.18 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closeSheet()
            }
          }}
          className="fixed inset-0 z-[65] flex items-end justify-center bg-black/72 backdrop-blur-sm"
        >
          <motion.div
            key="mobile-browse-sheet"
            initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0.9, y: '100%' }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0, y: 0 } : { opacity: 0.9, y: '100%' }}
            transition={
              reducedMotion
                ? { duration: 0.06 }
                : { type: 'spring', stiffness: 420, damping: 38, mass: 0.85 }
            }
            className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-x border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_-20px_60px_rgba(0,0,0,0.7)]"
          >
            {/* Grab Handle + Title + Close */}
            <div className="shrink-0 border-b border-[var(--border)]/70 px-4 pt-2.5 pb-3">
              <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black tracking-tight text-[var(--text-primary)]">
                    Quick Switch &amp; Browse
                  </h2>
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">
                    {GAME_CATALOG.length} games &amp; hubs
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    closeSheet()
                  }}
                  aria-label="Close browse sheet"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Instant Live Search Input */}
              <div className="mt-3 flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 transition focus-within:border-[var(--accent-primary)]">
                <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={`Search ${GAME_CATALOG.length} games, Sportsbook, VIP…`}
                  aria-label="Search games and hubs"
                  className="min-w-0 flex-1 bg-transparent py-2.5 text-sm font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('')
                      searchInputRef.current?.focus()
                    }}
                    aria-label="Clear search query"
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-white/10 hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3.5">
              {trimmedQuery ? (
                /* Instant Search Results */
                <div className="space-y-3">
                  {filteredHubs.length > 0 && (
                    <div>
                      <p className="mb-1.5 text-[10px] font-black tracking-[0.14em] text-[var(--text-muted)] uppercase">
                        Hubs &amp; Tools
                      </p>
                      <div className="space-y-1.5">
                        {filteredHubs.map((hub) => {
                          const Icon = hub.icon
                          return (
                            <button
                              key={hub.id}
                              type="button"
                              onClick={() => handleNavigate(hub.route)}
                              className="flex min-h-[48px] w-full items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-left transition active:scale-[0.99] hover:border-[var(--accent-primary)]/50"
                            >
                              <span
                                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--bg-canvas)]"
                                style={{ color: hub.accent }}
                              >
                                <Icon className="h-4 w-4" />
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-extrabold text-[var(--text-primary)]">
                                  {hub.title}
                                </p>
                                <p className="truncate text-[11px] text-[var(--text-muted)]">
                                  {hub.subtitle}
                                </p>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {filteredGames.length > 0 && (
                    <div>
                      <p className="mb-1.5 text-[10px] font-black tracking-[0.14em] text-[var(--text-muted)] uppercase">
                        Games ({filteredGames.length})
                      </p>
                      <div className="space-y-1.5">
                        {filteredGames.map((game) => (
                          <button
                            key={game.slug}
                            type="button"
                            onClick={() => handleNavigate(game.route)}
                            className="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-2 text-left transition active:scale-[0.99] hover:border-[var(--accent-primary)]/50"
                          >
                            <img
                              src={game.cover}
                              alt=""
                              loading="lazy"
                              className="h-10 w-8 shrink-0 rounded-md bg-[var(--bg-canvas)] object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-extrabold text-[var(--text-primary)]">
                                {game.title}
                              </p>
                              <p className="truncate text-[11px] text-[var(--text-muted)]">
                                {game.subtitle}
                              </p>
                            </div>
                            <span className="shrink-0 rounded-md bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-primary)] tabular-nums">
                              {game.rtpPct.toFixed(1)}%
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {filteredHubs.length === 0 && filteredGames.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 px-4 py-8 text-center">
                      <p className="text-xs font-bold text-[var(--text-secondary)]">
                        No matches for &ldquo;{query}&rdquo;
                      </p>
                      <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                        Try searching a slot title, original, Sportsbook, VIP, or Fairness.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                /* Default Browse Layout: Daily Vault & Race + Continue Playing + Categories + Jukebox + Skins + PWA */
                <div className="space-y-4">
                  {/* 1-Tap Profile Passport Card */}
                  <section aria-label="Profile Passport">
                    <button
                      type="button"
                      onClick={() => handleNavigate('/profile')}
                      className={`flex min-h-[52px] w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition active:scale-[0.98] ${
                        location.pathname.startsWith('/profile')
                          ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/12'
                          : 'border-[var(--border)] bg-[var(--bg-surface)] hover:border-white/25'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <img
                          src={profileAvatar.src}
                          alt=""
                          className="h-9 w-9 shrink-0 rounded-full border-2 object-cover"
                          style={{ borderColor: profileAvatar.accentHex }}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-black text-white">
                            {displayName}
                          </p>
                          <p className="truncate text-[10px] font-semibold text-[var(--text-muted)]">
                            {bioTag} · {activeVipTier.name}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-lg border border-amber-400/40 bg-amber-400/12 px-2.5 py-1 text-[10px] font-black text-amber-200">
                        Passport
                      </span>
                    </button>
                  </section>

                  {/* Daily Vault & Live 10m AI Sprint Race Quick-Launch */}
                  <section aria-label="Daily Vault and Live Sprint Race" className="space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        triggerHaptic('tap')
                        closeSheet()
                        dailyVaultStore.getState().openModal()
                      }}
                      className={`relative flex min-h-[50px] w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] ${
                        dailyVaultReady
                          ? 'border-emerald-400/55 bg-gradient-to-r from-emerald-500/14 via-amber-400/12 to-transparent'
                          : 'border-[var(--border)] bg-[var(--bg-surface)] hover:border-white/25'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-amber-400/40 bg-amber-400/15 text-amber-300">
                          <Gift className="h-4 w-4" />
                          {dailyVaultReady && (
                            <span className="absolute -right-1 -top-1 flex h-2.5 w-2.5">
                              {!reducedMotion && (
                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00e701] opacity-75" />
                              )}
                              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#00e701]" />
                            </span>
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-black text-white">
                            Daily Vault
                          </p>
                          <p className="truncate text-[10px] font-semibold text-[var(--text-muted)]">
                            {dailyVaultReady
                              ? '7-Day Streak & Free Lucky Wheel Ready!'
                              : '7-Day Streak Calendar & Lucky Wheel'}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-black ${
                          dailyVaultReady
                            ? 'bg-[#00e701] text-[#04180b]'
                            : 'border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {dailyVaultReady ? 'Claim' : 'Open'}
                      </span>
                    </button>

                    <SprintRaceCompactCard onNavigate={closeSheet} />
                  </section>

                  {/* Horizontal Continue Playing Strip */}
                  <section aria-label="Continue playing">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-[10px] font-black tracking-[0.15em] text-[var(--text-muted)] uppercase">
                        Continue Playing
                      </h3>
                      <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                        {favorites.length > 0 || recentlyPlayed.length > 0
                          ? 'Favorites & Recent'
                          : 'Quick Launch'}
                      </span>
                    </div>
                    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
                      {continueChips.map(({ game, kind }) => {
                        const isActive = location.pathname === game.route
                        return (
                          <button
                            key={game.slug}
                            type="button"
                            onClick={() => handleNavigate(game.route)}
                            className={`flex min-h-[48px] shrink-0 items-center gap-2 rounded-xl border px-2 py-1.5 pr-3 text-left transition active:scale-[0.98] ${
                              isActive
                                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/14'
                                : 'border-[var(--border)] bg-[var(--bg-surface)] hover:border-white/25'
                            }`}
                          >
                            <img
                              src={game.cover}
                              alt=""
                              loading="lazy"
                              className="h-9 w-7 shrink-0 rounded-md bg-[var(--bg-canvas)] object-cover"
                            />
                            <div className="min-w-0 max-w-[120px]">
                              <p className="truncate text-[11px] font-extrabold text-[var(--text-primary)]">
                                {game.title}
                              </p>
                              <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-[var(--text-muted)]">
                                {kind === 'fav' ? (
                                  <>
                                    <Star className="h-2.5 w-2.5 fill-amber-300 text-amber-300" />
                                    <span className="text-amber-300">Favorite</span>
                                  </>
                                ) : kind === 'recent' ? (
                                  <>
                                    <Clock className="h-2.5 w-2.5 text-[var(--accent-primary)]" />
                                    <span>Recent</span>
                                  </>
                                ) : (
                                  <>
                                    <Sparkles className="h-2.5 w-2.5 text-[var(--accent-primary)]" />
                                    <span>Popular</span>
                                  </>
                                )}
                              </p>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  {/* 2-Column Visual Category Grid (44px+ tap targets) */}
                  <section aria-label="Categories">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-[10px] font-black tracking-[0.15em] text-[var(--text-muted)] uppercase">
                        Explore Arenas
                      </h3>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleNavigate('/verify')}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--text-secondary)] hover:text-[var(--accent-primary)]"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          Fairness
                        </button>
                        <span className="text-[var(--border)]">·</span>
                        <button
                          type="button"
                          onClick={() => handleNavigate('/settings')}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <Settings className="h-3 w-3" />
                          Settings
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {categoryTiles.map((tile) => {
                        const Icon = tile.icon
                        const active =
                          location.pathname === tile.route ||
                          location.pathname.startsWith(`${tile.route}/`)
                        return (
                          <button
                            key={tile.id}
                            type="button"
                            onClick={() => handleNavigate(tile.route)}
                            className={`relative flex min-h-[54px] items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] ${
                              tile.wide ? 'col-span-2' : ''
                            } ${
                              active
                                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/12'
                                : 'border-[var(--border)] bg-[var(--bg-surface)] hover:border-white/25'
                            }`}
                          >
                            <span
                              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/8 bg-[var(--bg-canvas)]"
                              style={{ color: tile.accent }}
                            >
                              <Icon className="h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-extrabold text-[var(--text-primary)]">
                                  {tile.label}
                                </span>
                                {tile.badge && (
                                  <span
                                    className="shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-black leading-none text-[#04180b]"
                                    style={{ backgroundColor: tile.accent }}
                                  >
                                    {tile.badge}
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-[10px] font-semibold text-[var(--text-muted)]">
                                {tile.sublabel}
                              </p>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  {/* Studio BGM Jukebox Horizontal Pill Selector */}
                  <section aria-label="Studio BGM Jukebox">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="inline-flex items-center gap-1.5 text-[10px] font-black tracking-[0.15em] text-[var(--text-muted)] uppercase">
                        <Music className="h-3 w-3 text-sky-300" />
                        Studio BGM Jukebox
                      </h3>
                      <span className="truncate text-[10px] font-bold text-amber-300">
                        {currentStudioTrack.title} · {JUKEBOX_SHORT_LABELS[jukeboxMood]}
                      </span>
                    </div>
                    <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1">
                      {JUKEBOX_MOODS.map((mood) => {
                        const active = jukeboxMood === mood.id
                        return (
                          <button
                            key={mood.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleSelectJukeboxMood(mood.id)}
                            className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-extrabold transition active:scale-[0.97] ${
                              active
                                ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.2)]'
                                : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                            }`}
                          >
                            {JUKEBOX_SHORT_LABELS[mood.id]}
                          </button>
                        )
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        triggerHaptic('tap')
                        closeSheet()
                        openStudioJukebox()
                      }}
                      className="mt-2 flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-gradient-to-r from-amber-500/12 via-amber-400/8 to-transparent px-3 py-2 text-left transition active:scale-[0.98] hover:border-amber-300/60"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <Sliders className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                        <span className="truncate text-[11px] font-black text-amber-200">
                          Studio Jukebox &amp; Mixer
                        </span>
                      </span>
                      <span className="shrink-0 truncate text-[10px] font-bold text-[var(--text-muted)]">
                        {currentStudioTrack.bpm} BPM · Open
                      </span>
                    </button>
                  </section>

                  {/* Casino Skin Quick Swatches */}
                  <section aria-label="Casino Skins">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="inline-flex items-center gap-1.5 text-[10px] font-black tracking-[0.15em] text-[var(--text-muted)] uppercase">
                        <Palette className="h-3 w-3 text-amber-300" />
                        Casino Skins
                      </h3>
                      <span className="text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                        LV {level}
                      </span>
                    </div>
                    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
                      {CASINO_SKIN_CATALOG.map((skin) => {
                        const unlocked = isCasinoSkinUnlocked(skin.id, level, totalWagered)
                        const selected = activeSkin === skin.id
                        return (
                          <button
                            key={skin.id}
                            type="button"
                            aria-pressed={selected}
                            disabled={!unlocked}
                            onClick={() => handleSelectSkin(skin.id, unlocked)}
                            className={`flex shrink-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition active:scale-[0.98] ${
                              selected
                                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/14 text-white'
                                : unlocked
                                  ? 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-white/25'
                                  : 'cursor-not-allowed border-[var(--border)]/70 bg-[var(--bg-canvas)]/70 text-[var(--text-muted)] opacity-75'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2"
                              style={{
                                backgroundColor: skin.swatchHex,
                                borderColor: skin.accentHex,
                              }}
                            >
                              {!unlocked && <Lock className="h-2.5 w-2.5 text-white/80" />}
                            </span>
                            <div className="min-w-0">
                              <span className="block whitespace-nowrap text-[11px] font-extrabold leading-tight">
                                {SKIN_SHORT_LABELS[skin.id]}
                              </span>
                              <span className="block text-[9px] font-bold text-[var(--text-muted)]">
                                {selected
                                  ? 'Active'
                                  : unlocked
                                    ? 'Tap to apply'
                                    : `LV ${skin.unlockLevel}`}
                              </span>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  {/* Install GamPo App Lightweight PWA Card */}
                  <section aria-label="Install GamPo App">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-3">
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-emerald-400/35 bg-emerald-500/12 text-[#00e701]">
                            <Download className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-black text-white">
                              Install GamPo App
                            </p>
                            <p className="truncate text-[10px] font-semibold text-[var(--text-muted)]">
                              {installDone
                                ? 'Installed on home screen'
                                : 'Full-screen PWA shortcut · Zero store needed'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={handleInstallPwa}
                          className="shrink-0 rounded-lg border border-emerald-400/45 bg-emerald-500/15 px-2.5 py-1.5 text-[10px] font-black text-[#00e701] transition hover:bg-emerald-500/25"
                        >
                          {installDone
                            ? 'Installed'
                            : deferredInstallPrompt
                              ? 'Install'
                              : 'How to Add'}
                        </button>
                      </div>
                      {installTipVisible && (
                        <p className="mt-2 rounded-lg border border-white/10 bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[10px] font-medium text-[var(--text-secondary)]">
                          iOS Safari: tap Share → Add to Home Screen. Android Chrome: open menu (⋮) → Install App.
                        </p>
                      )}
                    </div>
                  </section>
                </div>
              )}
            </div>

            {/* Bottom Thumb Quick-Settings Bar */}
            <div className="pb-safe shrink-0 border-t border-[var(--border)] bg-[var(--bg-canvas)]/95 px-3 pt-2.5">
              {/* Compact Mobile LIVE Session Telemetry Ribbon when Stream Mode is ON */}
              {streamMode && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[var(--bg-panel)] px-3 py-1.5 text-[11px] tabular-nums">
                  <div className="flex items-center gap-1.5">
                    <span className="relative flex h-2 w-2 shrink-0">
                      {!reducedMotion && (
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
                      )}
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
                    </span>
                    <span className="text-[10px] font-black tracking-wider text-rose-300 uppercase">
                      LIVE Session
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className={`font-mono font-black ${netToneClass}`}>
                      {formatCompactNetGc(sessionNet)}
                    </span>
                    <span className="text-white/15">|</span>
                    <span className="font-mono font-bold text-amber-300">
                      {sessionPeakMult > 0 ? formatMultiplier(sessionPeakMult) : '—'}
                    </span>
                    <span className="inline-flex items-center gap-0.5 font-bold text-orange-300">
                      <Flame className="h-3 w-3" />
                      {sessionStreak}
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-4 gap-1.5">
                {/* Haptics Toggle */}
                <button
                  type="button"
                  onClick={handleToggleHaptics}
                  aria-pressed={hapticsEnabled}
                  aria-label={hapticsEnabled ? 'Disable haptics' : 'Enable haptics'}
                  className={`flex min-h-[46px] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-1.5 text-[10px] font-extrabold transition active:scale-[0.97] ${
                    hapticsEnabled
                      ? 'border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                  }`}
                >
                  <Vibrate className="h-4 w-4" />
                  <span className="leading-none">Haptics</span>
                </button>

                {/* LIVE Stream Mode Toggle + Compact Session Net */}
                <button
                  type="button"
                  onClick={handleToggleStream}
                  aria-pressed={streamMode}
                  aria-label={streamMode ? 'Disable LIVE Stream Mode' : 'Enable LIVE Stream Mode'}
                  className={`flex min-h-[46px] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-1.5 text-[10px] font-extrabold transition active:scale-[0.97] ${
                    streamMode
                      ? hypeLevel >= 2
                        ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
                        : 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                      : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                  }`}
                >
                  <span className="flex items-center gap-1">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        streamMode ? 'bg-rose-500' : 'bg-[var(--text-muted)]'
                      }`}
                    />
                    <Radio className="h-3.5 w-3.5" />
                  </span>
                  <span className="max-w-full truncate leading-none tabular-nums">
                    {streamMode ? formatCompactNetGc(sessionNet).replace(' GC', '') : 'LIVE Off'}
                  </span>
                </button>

                {/* Audio Mute Toggle */}
                <button
                  type="button"
                  onClick={handleToggleAudio}
                  aria-pressed={!soundMuted}
                  aria-label={soundMuted ? 'Unmute audio' : 'Mute audio'}
                  className={`flex min-h-[46px] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-1.5 text-[10px] font-extrabold transition active:scale-[0.97] ${
                    !soundMuted
                      ? 'border-white/15 bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  <span className="leading-none">{soundMuted ? 'Muted' : 'Audio'}</span>
                </button>

                {/* Odds Mode Cycle: Strict / Balanced / Lucky */}
                <button
                  type="button"
                  onClick={handleCycleOdds}
                  aria-label={`Odds mode ${activeOddsConfig.shortLabel}. Tap to cycle.`}
                  className="flex min-h-[46px] flex-col items-center justify-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-1 py-1.5 text-[10px] font-extrabold text-[var(--text-primary)] transition active:scale-[0.97]"
                >
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 rounded-full shadow-[0_0_8px_currentColor]"
                    style={{
                      backgroundColor: activeOddsConfig.accentHex,
                      color: activeOddsConfig.accentHex,
                    }}
                  />
                  <span className="leading-none" style={{ color: activeOddsConfig.accentHex }}>
                    {activeOddsConfig.shortLabel}
                  </span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default MobileBrowseSheet
