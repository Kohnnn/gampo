import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Command,
  Crown,
  Flame,
  Gift,
  Grid3X3,
  Menu,
  MessageSquare,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Vibrate,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { GAME_CATALOG, catalogBySlug, findGameByRoute, getGame, type CatalogEntry } from '../core/catalog'
import { useBountyStore } from '../core/bountyStore'
import { formatCredits } from '../core/format'
import { STARTING_BALANCE, walletStore, type AppSkin } from '../core/walletStore'
import {
  ALL_MISSIONS,
  PRACTICE_RAIN_GC,
  evaluateMissionProgress,
  formatCompactGc,
  formatPracticeRainCountdown,
  getPracticeRainRemainingMs,
  getVipTierForWagered,
  isMissionClaimed,
  isPracticeRainReady,
  progressionStore,
  type MissionDefinition,
} from '../core/progressionStore'
import {
  oddsModeStore,
  ODDS_MODES,
  getOddsModeConfig,
  type OddsMode,
} from '../core/oddsModeStore'
import { audioEngine, playSound } from '../core/audio'
import {
  dailyVaultStore,
  hasAnyDailyRewardReady,
  useDailyVaultStore,
} from '../core/dailyVaultStore'
import { triggerHaptic, useHapticsStore } from '../core/haptics'
import { getProfileAvatarById, useProfileStore } from '../core/profileStore'
import { useStreamHypeStore } from '../core/streamHypeStore'
import { MOBILE_BROWSE_OPEN_EVENT } from './MobileBrowseSheet'
import { openHotkeyCheatsheet } from './HotkeyCheatsheetModal'
import { isMobileGameRoute } from './MobileNav'
import type { LedgerEntry } from '../core/types'

export interface HeaderProps {
  onFairness?: () => void
  onToggleSidebar?: () => void
  sidebarOpen?: boolean
  onToggleChat?: () => void
  chatOpen?: boolean
  chatUnread?: number
  skin?: AppSkin
}

function GcCoinBadge({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  const cls = size === 'lg'
    ? 'h-7 w-7 text-[11px]'
    : 'h-4 w-4 text-[8px] sm:h-5 sm:w-5 sm:text-[9px]'
  return (
    <span
      className={`inline-grid shrink-0 place-items-center rounded-full border border-[var(--accent-gold)]/70 bg-gradient-to-br from-[#ffce00] to-[#d49b27] font-black tracking-tight text-[#0f212e] shadow-sm ${cls}`}
      aria-hidden="true"
    >
      GC
    </span>
  )
}

function ledgerLabel(entry: LedgerEntry): string {
  if (entry.kind === 'stake') {
    return entry.game ? `${getGame(entry.game)?.title ?? entry.game} bet` : 'Bet'
  }
  if (entry.kind === 'return') {
    return entry.game ? `${getGame(entry.game)?.title ?? entry.game} win` : 'Win return'
  }
  if (entry.kind === 'practice-credit') {
    return entry.meta?.milestoneId ? 'Milestone grant' : 'GC refill'
  }
  if (entry.kind === 'reset') return 'Balance reset'
  if (entry.kind === 'adjustment') {
    if (entry.meta?.action === 'vault-lock') return 'VIP Vault lock'
    if (entry.meta?.action === 'vault-release') return 'VIP Vault release'
    return entry.label ?? 'Adjustment'
  }
  return 'Adjustment'
}

export function Header({
  onFairness,
  onToggleSidebar,
  sidebarOpen,
  onToggleChat,
  chatOpen = false,
  chatUnread = 0,
  skin: skinProp,
}: HeaderProps = {}) {
  void skinProp
  const navigate = useNavigate()
  const location = useLocation()

  const balance = walletStore((s) => s.balance)
  const totalWagered = walletStore((s) => s.totalWagered)
  const casesOpenedCount = walletStore((s) => s.casesOpenedCount)
  const level = walletStore((s) => s.level)
  const soundMuted = walletStore((s) => s.soundMuted)
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const history = walletStore((s) => s.history)
  const recentlyPlayed = walletStore((s) => s.recentlyPlayed)
  const claimPracticeCredits = walletStore((s) => s.claimPracticeCredits)
  const resetBalance = walletStore((s) => s.resetBalance)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)

  const lastPracticeRainAt = progressionStore((s) => s.lastPracticeRainAt)
  const bonusVipXp = progressionStore((s) => s.bonusVipXp)
  const claimedMissions = progressionStore((s) => s.claimedMissions)
  const claimedWeeklyMissions = progressionStore((s) => s.claimedWeeklyMissions)
  const claimedLifetimeMissions = progressionStore((s) => s.claimedLifetimeMissions)
  const totalStreakClaims = progressionStore((s) => s.totalStreakClaims)
  const unlockedRelicsCount = progressionStore((s) => s.unlockedRelics.length)
  const claimPracticeRain = progressionStore((s) => s.claimPracticeRain)
  const claimTrackedMission = progressionStore((s) => s.claimTrackedMission)
  const openChestModal = progressionStore((s) => s.openChestModal)

  const hapticsEnabled = useHapticsStore((s) => s.enabled)
  const toggleHaptics = useHapticsStore((s) => s.toggle)

  const streamMode = useStreamHypeStore((s) => s.streamMode)
  const hypeLevel = useStreamHypeStore((s) => s.hypeLevel)
  const toggleStreamMode = useStreamHypeStore((s) => s.toggleStreamMode)

  const dailyLastClaimDate = useDailyVaultStore((s) => s.lastClaimDate)
  const dailyLastWheelDate = useDailyVaultStore((s) => s.lastWheelDate)
  const dailyVaultReady = hasAnyDailyRewardReady({
    lastClaimDate: dailyLastClaimDate,
    lastWheelDate: dailyLastWheelDate,
  })

  const displayName = useProfileStore((s) => s.displayName)
  const avatarId = useProfileStore((s) => s.avatarId)
  const profileAvatar = useMemo(() => getProfileAvatarById(avatarId), [avatarId])

  const [rainClockMs, setRainClockMs] = useState(() => Date.now())
  const rainRemainingMs = getPracticeRainRemainingMs(lastPracticeRainAt, rainClockMs)
  const rainReady = isPracticeRainReady(lastPracticeRainAt, rainClockMs)
  const rainCountdown = formatPracticeRainCountdown(rainRemainingMs)
  const activeVipTier = getVipTierForWagered(totalWagered, bonusVipXp)

  const oddsMode = oddsModeStore((s) => s.mode)
  const setOddsMode = oddsModeStore((s) => s.setMode)
  const activeOddsConfig = getOddsModeConfig(oddsMode)

  const [oddsOpen, setOddsOpen] = useState(false)
  const [vaultOpen, setVaultOpen] = useState(false)
  const oddsContainerRef = useRef<HTMLDivElement>(null)
  const vaultContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (rainReady) return undefined
    const timer = window.setInterval(() => setRainClockMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [rainReady, lastPracticeRainAt])

  const readyQuests = useMemo<MissionDefinition[]>(() => {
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
    const ready: MissionDefinition[] = []
    for (const mission of ALL_MISSIONS) {
      if (isMissionClaimed(mission.track, mission.id, claimState, now)) continue
      const progress = evaluateMissionProgress(mission, history, now, evalCtx)
      if (progress.ready) ready.push(mission)
    }
    return ready.sort((a, b) => b.rewardGc - a.rewardGc)
  }, [
    history,
    casesOpenedCount,
    totalWagered,
    claimedMissions,
    claimedWeeklyMissions,
    claimedLifetimeMissions,
    totalStreakClaims,
    unlockedRelicsCount,
  ])

  const claimableBounties = useBountyStore((s) => s.getClaimableCount())
  const totalVaultClaimables = readyQuests.length + (rainReady ? 1 : 0) + claimableBounties

  const [quickHopperOpen, setQuickHopperOpen] = useState(false)
  const [quickHopperTab, setQuickHopperTab] = useState<'recent' | 'hot' | 'slots' | 'live' | 'cs2'>('hot')

  const prevBalanceRef = useRef(balance)
  const displayBalanceRef = useRef(balance)
  const odometerRafRef = useRef<number | null>(null)
  const deltaIdRef = useRef(0)
  const [displayBalance, setDisplayBalance] = useState(balance)
  const [flash, setFlash] = useState<'up' | 'down' | null>(null)
  const [deltaPopup, setDeltaPopup] = useState<{
    id: number
    amount: number
    tone: 'up' | 'down'
  } | null>(null)

  const [walletOpen, setWalletOpen] = useState(false)
  const [customGrant, setCustomGrant] = useState('1000')
  const [walletNotice, setWalletNotice] = useState('')

  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const searchContainerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const prev = prevBalanceRef.current
    if (balance === prev) return

    const delta = Math.round((balance - prev) * 100) / 100
    const direction: 'up' | 'down' = delta > 0 ? 'up' : 'down'
    setFlash(direction)
    prevBalanceRef.current = balance

    const showPopup =
      delta >= 0.01 ||
      delta <= -Math.max(25, Math.min(250, prev * 0.15))

    let popupTimer: number | undefined
    if (showPopup) {
      deltaIdRef.current += 1
      setDeltaPopup({
        id: deltaIdRef.current,
        amount: delta,
        tone: direction,
      })
      popupTimer = window.setTimeout(() => setDeltaPopup(null), 1500)
    }

    if (odometerRafRef.current !== null) {
      window.cancelAnimationFrame(odometerRafRef.current)
      odometerRafRef.current = null
    }

    if (reducedMotion) {
      displayBalanceRef.current = balance
      setDisplayBalance(balance)
    } else {
      const startVal = displayBalanceRef.current
      const diff = balance - startVal
      const durationMs = Math.min(620, Math.max(240, Math.abs(diff) > 500 ? 560 : 380))
      const startTs = performance.now()

      const tick = (now: number) => {
        const progress = Math.min(1, (now - startTs) / durationMs)
        const eased = 1 - Math.pow(1 - progress, 3)
        const nextVal = progress >= 1 ? balance : startVal + diff * eased
        displayBalanceRef.current = nextVal
        setDisplayBalance(nextVal)
        if (progress < 1) {
          odometerRafRef.current = window.requestAnimationFrame(tick)
        } else {
          odometerRafRef.current = null
        }
      }

      odometerRafRef.current = window.requestAnimationFrame(tick)
    }

    const flashTimer = window.setTimeout(() => setFlash(null), 700)
    return () => {
      window.clearTimeout(flashTimer)
      if (popupTimer !== undefined) window.clearTimeout(popupTimer)
      if (odometerRafRef.current !== null) {
        window.cancelAnimationFrame(odometerRafRef.current)
        odometerRafRef.current = null
      }
    }
  }, [balance, reducedMotion])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
        window.setTimeout(() => searchInputRef.current?.focus(), 0)
      } else if (event.key === 'Escape') {
        if (quickHopperOpen) {
          setQuickHopperOpen(false)
        } else if (vaultOpen) {
          setVaultOpen(false)
        } else if (oddsOpen) {
          setOddsOpen(false)
        } else if (searchOpen) {
          setSearchOpen(false)
          setActiveIndex(0)
        } else if (walletOpen) {
          setWalletOpen(false)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [oddsOpen, quickHopperOpen, searchOpen, vaultOpen, walletOpen])

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setSearchOpen(false)
      }
      if (
        oddsContainerRef.current &&
        !oddsContainerRef.current.contains(event.target as Node)
      ) {
        setOddsOpen(false)
      }
      if (
        vaultContainerRef.current &&
        !vaultContainerRef.current.contains(event.target as Node)
      ) {
        setVaultOpen(false)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [])

  useEffect(() => {
    setSearchOpen(false)
    setOddsOpen(false)
    setVaultOpen(false)
    setQuickHopperOpen(false)
    setActiveIndex(0)
  }, [location.pathname])

  const results = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return GAME_CATALOG.slice(0, 8)
    return GAME_CATALOG.filter((game) =>
      `${game.title} ${game.subtitle} ${game.category} ${game.engine} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(term),
    ).slice(0, 10)
  }, [query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  const toggleSound = () => {
    const nextMuted = !soundMuted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
    if (!nextMuted) playSound('click')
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

  const handleClaimQuestFromVault = (mission: MissionDefinition) => {
    const now = Date.now()
    const res = claimTrackedMission(mission.track, mission.id, mission.rewardGc, now)
    if (!res.ok) return
    playSound('win')
    playSound('chip')
    triggerHaptic('win')
    openChestModal({
      id: `header-quest-${mission.track}-${mission.id}-${now}`,
      title: mission.title,
      subtitle: mission.description,
      tierLabel:
        mission.track === 'lifetime'
          ? 'LIFETIME QUEST CHEST'
          : mission.track === 'weekly'
            ? 'WEEKLY QUEST CHEST'
            : 'DAILY QUEST CHEST',
      accentHex: mission.accent || '#f5c451',
      gcReward: res.amountGc,
    })
    setVaultOpen(false)
  }

  const handleClaimPracticeRain = () => {
    if (!rainReady) return
    const now = Date.now()
    const result = claimPracticeRain(now)
    if (result.ok) {
      playSound('chip')
      triggerHaptic('cashout')
      setRainClockMs(now)
    }
  }

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!results.length) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSearchOpen(true)
      setActiveIndex((idx) => (idx + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((idx) => (idx - 1 + results.length) % results.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const selected = results[activeIndex]
      if (selected) {
        setQuery('')
        setSearchOpen(false)
        navigate(selected.route)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setSearchOpen(false)
    }
  }

  const handleQuickGrant = (amount: number) => {
    if (claimPracticeCredits(amount)) {
      playSound('chip')
      setWalletNotice(`Credited +${amount.toLocaleString('en-US')} GC.`)
    }
  }

  const handleCustomGrant = () => {
    const parsed = Math.floor(Number(customGrant))
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setWalletNotice('Enter a positive GC amount.')
      return
    }
    const capped = Math.min(parsed, 1_000_000)
    if (claimPracticeCredits(capped)) {
      playSound('chip')
      setWalletNotice(`Credited +${capped.toLocaleString('en-US')} GC.`)
      setCustomGrant('1000')
    }
  }

  const handleReset = () => {
    resetBalance()
    playSound('click')
    setWalletNotice(`Balance reset to ${STARTING_BALANCE.toLocaleString('en-US')} GC.`)
  }

  const recentLedger = useMemo(() => [...history].reverse().slice(0, 10), [history])

  const isGameRoute = isMobileGameRoute(location.pathname)
  const activeGameTitle = useMemo(() => {
    const matched = findGameByRoute(location.pathname)
    if (matched) return matched.title
    if (location.pathname === '/tome-of-life') return 'Tome of Life'
    if (location.pathname.startsWith('/slots/')) return 'Slots'
    return 'GamPo'
  }, [location.pathname])

  const handleMobileBack = () => {
    playSound('click')
    triggerHaptic('tap')
    if (typeof window !== 'undefined' && window.history.length > 1) {
      navigate(-1)
    } else {
      navigate('/')
    }
  }

  const handleOpenMobileBrowse = () => {
    playSound('click')
    triggerHaptic('tap')
    setQuickHopperOpen(false)
    document.dispatchEvent(new CustomEvent(MOBILE_BROWSE_OPEN_EVENT))
  }

  const quickHopperGames = useMemo<CatalogEntry[]>(() => {
    const hotSlugs = [
      'sky-blimp',
      'zeus-vs-hades',
      'dragons-fortune',
      'bac-bo',
      'celestial-princess',
      'crazy-wheel',
      'crash',
      'mines',
      'pulse-markets',
      'plinko',
      'blackjack',
      'aviator-jetx',
    ]
    const liveSlugs = new Set([
      'sky-blimp',
      'crazy-wheel',
      'metropolis-tycoon',
      'funky-disco',
      'crazy-pachinko',
      'mega-ball',
      'bankers-vault',
      'bac-bo',
      'dragon-tiger',
      'lightning-roulette',
      'blackjack',
      'roulette',
      'baccarat',
    ])
    const cs2Slugs = new Set([
      'cases',
      'upgrader',
      'roll',
      'clucknboom',
      'diceduels',
      'packs',
      'coinflip',
    ])

    if (quickHopperTab === 'recent') {
      const recentEntries = recentlyPlayed
        .map((slug) => catalogBySlug[slug])
        .filter((g): g is CatalogEntry => Boolean(g))
      if (recentEntries.length > 0) return recentEntries.slice(0, 12)
      return hotSlugs
        .map((slug) => catalogBySlug[slug])
        .filter((g): g is CatalogEntry => Boolean(g))
        .slice(0, 10)
    }
    if (quickHopperTab === 'hot') {
      return hotSlugs
        .map((slug) => catalogBySlug[slug])
        .filter((g): g is CatalogEntry => Boolean(g))
    }
    if (quickHopperTab === 'slots') {
      return GAME_CATALOG.filter((g) => g.category === 'slots').slice(0, 16)
    }
    if (quickHopperTab === 'live') {
      return GAME_CATALOG.filter((g) => liveSlugs.has(g.slug) || g.category === 'tables').slice(0, 14)
    }
    return GAME_CATALOG.filter((g) => cs2Slugs.has(g.slug))
  }, [quickHopperTab, recentlyPlayed])

  const handleOpenGuide = () => {
    playSound('click')
    triggerHaptic('tap')
    document.dispatchEvent(new CustomEvent('gampo:open-guide', { detail: { tab: 'guide' } }))
  }

  return (
    <>
      <header
        className={`sticky top-0 z-30 max-w-full border-b border-[var(--border)] bg-[var(--bg-panel)]/95 shadow-[0_4px_20px_rgba(0,0,0,0.32)] backdrop-blur-md ${
          isGameRoute ? 'h-11 md:h-16' : 'h-16'
        }`}
      >
        {/* Sleek 44px In-Game Mobile Mini-Header (< md on playable game routes) */}
        {isGameRoute && (
          <div className="flex h-full w-full items-center justify-between gap-1.5 px-2 md:hidden">
            {/* Left: Back + Active Game Switcher Pill */}
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <button
                type="button"
                onClick={handleMobileBack}
                aria-label="Go back"
                title="Back"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] active:scale-95"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setQuickHopperOpen((prev) => !prev)
                }}
                aria-expanded={quickHopperOpen}
                aria-label={`Quick switch game from ${activeGameTitle}`}
                title="Quick switch game"
                className={`inline-flex h-8 min-w-0 max-w-full items-center gap-1 rounded-full border px-2.5 text-xs font-extrabold text-[var(--text-primary)] transition active:scale-[0.98] ${
                  quickHopperOpen
                    ? 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)]/14'
                    : 'border-[var(--border)] bg-[var(--bg-surface)]'
                }`}
              >
                <span className="truncate">{activeGameTitle}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
                    quickHopperOpen ? 'rotate-180 text-[var(--accent-primary)]' : ''
                  }`}
                />
              </button>
            </div>

            {/* Right: Guide Icon + Compact Balance GC + Refill + */}
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={handleOpenGuide}
                aria-label="Open game guide"
                title="Game Guide"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--accent-primary)] active:scale-95"
              >
                <BookOpen className="h-3.5 w-3.5" />
              </button>

              <div
                className={`inline-flex items-stretch overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] shadow-inner transition ${
                  flash === 'up'
                    ? 'balance-flash-up border-[var(--accent-primary)]'
                    : flash === 'down'
                      ? 'balance-flash-down border-[var(--accent-danger)]'
                      : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setWalletNotice('')
                    setWalletOpen(true)
                  }}
                  aria-label={`Balance ${formatCredits(balance)}. Open GC wallet.`}
                  className="flex min-w-0 items-center gap-1 px-2 py-1 text-left transition hover:bg-[var(--bg-panel)]"
                >
                  <span
                    className={`whitespace-nowrap tabular-nums text-[11px] font-bold tracking-tight transition-colors ${
                      flash === 'up'
                        ? 'text-[var(--accent-primary)]'
                        : flash === 'down'
                          ? 'text-[var(--accent-danger)]'
                          : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {Math.abs(displayBalance) >= 10_000
                      ? formatCompactGc(displayBalance, false)
                      : displayBalance.toLocaleString('en-US', {
                          minimumFractionDigits: 0,
                          maximumFractionDigits: 0,
                        })}
                  </span>
                  <GcCoinBadge />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setWalletNotice('')
                    setWalletOpen(true)
                  }}
                  aria-label="Add GC"
                  title="GC Wallet & Refill"
                  className="gampo-gradient-btn flex shrink-0 items-center justify-center bg-[var(--accent-secondary)] px-2 py-1 text-xs font-extrabold text-[var(--accent-primary-ink)] transition active:scale-[0.97]"
                >
                  <Plus className="h-3.5 w-3.5 stroke-[2.8]" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Full Header (md+ everywhere, and < md on Lobby / Hub routes) */}
        <div
          className={`h-full w-full items-center justify-between gap-1 px-2 sm:gap-2 sm:px-4 ${
            isGameRoute ? 'hidden md:flex' : 'flex'
          }`}
        >
        {/* Left: Sidebar Toggle + GamPo Script Wordmark */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {onToggleSidebar && (
            <button
              type="button"
              onClick={() => {
                playSound('click')
                onToggleSidebar()
              }}
              aria-label="Toggle navigation sidebar"
              aria-expanded={sidebarOpen}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] sm:h-9 sm:w-9"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}
          <Link
            to="/"
            className="inline-flex shrink-0 items-center rounded-lg py-1 pr-0.5 transition hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            aria-label="GamPo Lobby"
          >
            <span className="gampo-wordmark text-[21px] leading-none sm:text-[30px]">GamPo</span>
          </Link>
        </div>

        {/* Center: Wallet Pill + Odometer + Floating +GC Delta */}
        <div className="relative flex shrink-0 items-center">
          <AnimatePresence>
            {deltaPopup && (
              <motion.span
                key={deltaPopup.id}
                aria-live="polite"
                initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 6, scale: 0.9 }}
                animate={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 1, y: -2, scale: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.94 }}
                transition={{ duration: 0.28, ease: 'easeOut' }}
                className={`pointer-events-none absolute -bottom-6 left-2 z-40 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-black tracking-tight tabular-nums shadow-lg backdrop-blur-sm ${
                  deltaPopup.tone === 'up'
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300 shadow-[0_0_12px_rgba(0,231,1,0.3)]'
                    : 'border-slate-500/45 bg-slate-800/85 text-slate-300'
                }`}
              >
                {deltaPopup.amount > 0 ? '+' : ''}
                {Math.abs(deltaPopup.amount) >= 100_000
                  ? formatCompactGc(deltaPopup.amount)
                  : `${deltaPopup.amount.toLocaleString('en-US', {
                      minimumFractionDigits: Number.isInteger(deltaPopup.amount) ? 0 : 2,
                      maximumFractionDigits: 2,
                    })} GC`}
              </motion.span>
            )}
          </AnimatePresence>

          <div
            className={`inline-flex items-stretch overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] shadow-inner transition ${
              flash === 'up'
                ? 'balance-flash-up border-[var(--accent-primary)]'
                : flash === 'down'
                  ? 'balance-flash-down border-[var(--accent-danger)]'
                  : ''
            }`}
          >
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setWalletNotice('')
                setWalletOpen(true)
              }}
              aria-label={`Balance ${formatCredits(balance)}. Open GC wallet.`}
              title={formatCredits(balance)}
              className="flex min-w-0 items-center gap-1 px-1.5 py-1.5 text-left transition hover:bg-[var(--bg-panel)] sm:gap-2 sm:px-3 sm:py-2"
            >
              <span
                className={`whitespace-nowrap tabular-nums text-[11px] font-bold tracking-tight transition-colors sm:text-sm ${
                  flash === 'up'
                    ? 'text-[var(--accent-primary)]'
                    : flash === 'down'
                      ? 'text-[var(--accent-danger)]'
                      : 'text-[var(--text-primary)]'
                }`}
              >
                <span className="sm:hidden">
                  {Math.abs(displayBalance) >= 10_000
                    ? formatCompactGc(displayBalance, false)
                    : displayBalance.toLocaleString('en-US', {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 0,
                      })}
                </span>
                <span className="hidden sm:inline">
                  {displayBalance.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
              </span>
              <GcCoinBadge />
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setWalletNotice('')
                setWalletOpen(true)
              }}
              aria-label="Add GC"
              title="GC Wallet & Refill"
              className="gampo-gradient-btn flex shrink-0 items-center gap-1 bg-[var(--accent-secondary)] px-1.5 py-1.5 text-xs font-extrabold text-[var(--accent-primary-ink)] transition hover:bg-[var(--accent-secondary-hover)] active:scale-[0.98] sm:px-2.5 sm:py-2"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.8] sm:h-4 sm:w-4" />
              <span className="hidden md:inline">GC</span>
            </button>
          </div>
        </div>

        {/* Right: Search, LIVE Stream Toggle, Haptics, Audio, Odds Mode, Compact VIP Vault Pill, Live Floor, Fairness, Settings */}
        <div className="flex shrink-0 items-center gap-1">
          {/* Instant game search */}
          <div ref={searchContainerRef} className="relative">
            <div className="hidden items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 transition focus-within:border-[var(--accent-secondary)] 2xl:flex">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onFocus={() => setSearchOpen(true)}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setSearchOpen(true)
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search games…"
                aria-label="Search games"
                className="w-32 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="inline-flex items-center gap-0.5 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                  <Command className="h-2.5 w-2.5" />K
                </kbd>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setSearchOpen((prev) => !prev)
                window.setTimeout(() => searchInputRef.current?.focus(), 0)
              }}
              aria-label="Search games"
              title="Search games (Ctrl+K)"
              className="hidden h-9 w-9 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] sm:grid 2xl:hidden"
            >
              <Search className="h-4 w-4" />
            </button>

            {searchOpen && (
              <div
                role="listbox"
                aria-label="Game search results"
                className="absolute right-0 top-12 z-50 w-[min(360px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_18px_44px_rgba(0,0,0,0.55)]"
              >
                <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2.5 2xl:hidden">
                  <Search className="h-4 w-4 text-[var(--text-muted)]" />
                  <input
                    autoFocus
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder={`Search all ${GAME_CATALOG.length} games…`}
                    className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                  />
                  <button
                    type="button"
                    onClick={() => setSearchOpen(false)}
                    aria-label="Close search"
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="max-h-80 overflow-y-auto p-1.5">
                  {results.length > 0 ? (
                    results.map((game, index) => (
                      <Link
                        key={game.slug}
                        to={game.route}
                        role="option"
                        aria-selected={index === activeIndex}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => {
                          setQuery('')
                          setSearchOpen(false)
                        }}
                        className={`flex items-center gap-3 rounded-lg px-2.5 py-2 transition ${
                          index === activeIndex
                            ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <img
                          src={game.cover}
                          alt=""
                          className="h-9 w-7 shrink-0 rounded bg-[var(--bg-canvas)] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-[var(--text-primary)]">{game.title}</p>
                          <p className="truncate text-[11px] text-[var(--text-muted)]">{game.subtitle}</p>
                        </div>
                        <span className="shrink-0 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-primary)] tabular-nums">
                          {game.rtpPct.toFixed(1)}%
                        </span>
                      </Link>
                    ))
                  ) : (
                    <p className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                      No games matching &ldquo;{query}&rdquo;
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 1-Click LIVE Stream Broadcast Mode Toggle Pill */}
          <button
            type="button"
            onClick={handleToggleStream}
            aria-label={streamMode ? 'Disable LIVE Stream Broadcast Mode' : 'Enable LIVE Stream Broadcast Mode'}
            aria-pressed={streamMode}
            title={streamMode ? 'LIVE Stream Mode On — click to hide HUD & crowd chat' : 'Enable LIVE Stream Mode'}
            className={`hidden h-8 shrink-0 items-center justify-center gap-1 rounded-lg border px-1.5 text-[11px] font-black tracking-wider uppercase transition sm:inline-flex sm:h-9 sm:px-2.5 ${
              streamMode
                ? hypeLevel >= 2
                  ? 'border-amber-400/60 bg-amber-500/15 text-amber-200 shadow-[0_0_14px_rgba(245,196,81,0.25)]'
                  : 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-white/25 hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="relative flex h-2 w-2 shrink-0">
              {streamMode && !reducedMotion && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
              )}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  streamMode ? 'bg-rose-500' : 'bg-[var(--text-muted)]'
                }`}
              />
            </span>
            <Radio className="h-3.5 w-3.5 sm:hidden" />
            <span className="hidden sm:inline">LIVE</span>
          </button>

          {/* Haptics Vibration Toggle */}
          <button
            type="button"
            onClick={handleToggleHaptics}
            aria-label={hapticsEnabled ? 'Disable phone vibration haptics' : 'Enable phone vibration haptics'}
            aria-pressed={hapticsEnabled}
            title={hapticsEnabled ? 'Haptics / Vibration On' : 'Haptics / Vibration Off'}
            className={`hidden h-8 w-8 shrink-0 place-items-center rounded-lg border transition sm:grid sm:h-9 sm:w-9 ${
              hapticsEnabled
                ? 'border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)] hover:bg-[var(--accent-primary)]/18'
                : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Vibrate className="h-4 w-4" />
          </button>

          {/* Audio toggle */}
          <button
            type="button"
            onClick={toggleSound}
            aria-label={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
            title={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
            className={`hidden h-9 w-9 place-items-center rounded-lg transition md:grid ${
              soundMuted
                ? 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          {/* 3-Mode Odds Quick-Switch Pill */}
          <div ref={oddsContainerRef} className="relative">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setOddsOpen((prev) => !prev)
              }}
              aria-label={`Odds mode: ${activeOddsConfig.label}. Click to switch.`}
              aria-expanded={oddsOpen}
              aria-haspopup="menu"
              title={`Odds Mode: ${activeOddsConfig.label} (cap ${(activeOddsConfig.maxRtp * 100).toFixed(1)}% RTP)`}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-1.5 text-xs font-extrabold text-[var(--text-primary)] transition hover:border-white/25 hover:bg-[var(--bg-surface-hover)] sm:h-9 sm:gap-1.5 sm:px-2.5"
            >
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full shadow-[0_0_8px_currentColor] sm:h-2 sm:w-2"
                style={{ backgroundColor: activeOddsConfig.accentHex, color: activeOddsConfig.accentHex }}
              />
              <span className="hidden md:inline">{activeOddsConfig.shortLabel}</span>
              <ChevronDown
                className={`h-3 w-3 text-[var(--text-muted)] transition-transform ${
                  oddsOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {oddsOpen && (
              <div
                role="menu"
                aria-label="Odds modes"
                className="absolute right-0 top-11 z-50 w-[min(300px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.6)]"
              >
                <div className="flex items-center justify-between px-2.5 py-1.5">
                  <span className="text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">
                    Odds Mode
                  </span>
                  <span className="text-[10px] font-bold text-[var(--text-muted)]">
                    House Preset
                  </span>
                </div>
                <div className="space-y-1">
                  {ODDS_MODES.map((cfg) => {
                    const isSelected = cfg.id === oddsMode
                    const winPct = Math.round((cfg.winBoost - 1) * 100)
                    const payPct = Math.round((cfg.payoutBoost - 1) * 100)
                    const boostSummary =
                      winPct > 0 || payPct > 0
                        ? `+${winPct}% win · +${payPct}% pay`
                        : '1.00× baseline'
                    return (
                      <button
                        key={cfg.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        onClick={() => {
                          setOddsMode(cfg.id as OddsMode)
                          playSound('click')
                          setOddsOpen(false)
                        }}
                        className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                          isSelected
                            ? 'bg-[var(--bg-surface-hover)] ring-1 ring-white/15'
                            : 'hover:bg-[var(--bg-surface)]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: cfg.accentHex }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-black text-white">{cfg.label}</span>
                            {isSelected && (
                              <Check className="h-3.5 w-3.5 shrink-0" style={{ color: cfg.accentHex }} />
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] font-bold tabular-nums">
                            <span style={{ color: cfg.accentHex }}>{boostSummary}</span>
                            <span className="text-[var(--text-muted)]">·</span>
                            <span className="text-[var(--text-secondary)]">
                              ≤{(cfg.maxRtp * 100).toFixed(1)}% RTP
                            </span>
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Compact Daily Vault Gift Trigger (Calendar + Lucky Wheel) */}
          <button
            type="button"
            data-testid="daily-vault-btn"
            onClick={() => {
              playSound('click')
              triggerHaptic('tap')
              dailyVaultStore.getState().openModal()
            }}
            aria-label={
              dailyVaultReady
                ? 'Open Daily Vault (daily reward ready)'
                : 'Open Daily Vault'
            }
            title={
              dailyVaultReady
                ? 'Daily Vault — Streak & Lucky Wheel Ready!'
                : 'Daily Vault'
            }
            className={`relative inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border px-1.5 text-xs font-extrabold transition sm:h-9 sm:px-2.5 ${
              dailyVaultReady
                ? 'border-emerald-400/55 bg-gradient-to-r from-emerald-500/16 to-amber-400/16 text-amber-200 shadow-[0_0_14px_rgba(0,231,1,0.18)] hover:border-amber-300'
                : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-white/25 hover:text-[var(--text-primary)]'
            }`}
          >
            <Gift className={`h-3.5 w-3.5 shrink-0 ${dailyVaultReady ? 'text-amber-300' : ''}`} />
            <span className="hidden whitespace-nowrap lg:inline">Daily</span>
            {dailyVaultReady && (
              <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
                {!reducedMotion && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00e701] opacity-75" />
                )}
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-gradient-to-br from-[#00e701] to-amber-300 ring-1 ring-[var(--bg-panel)]" />
              </span>
            )}
          </button>

          {/* Sleek Compact VIP Vault Pill (replaces bulky Claim banner + redundant rain/VIP pills) */}
          <div ref={vaultContainerRef} className="relative">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setVaultOpen((prev) => !prev)
              }}
              aria-label={
                totalVaultClaimables > 0
                  ? `VIP Vault with ${totalVaultClaimables} ready rewards`
                  : `VIP Vault · ${activeVipTier.name}`
              }
              aria-expanded={vaultOpen}
              aria-haspopup="dialog"
              title={`VIP Vault · ${activeVipTier.name} LV ${level}${totalVaultClaimables > 0 ? ` (${totalVaultClaimables} ready)` : ''}`}
              className={`relative inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-1.5 text-xs font-extrabold transition tabular-nums sm:h-9 sm:gap-1.5 sm:px-2.5 ${
                totalVaultClaimables > 0
                  ? 'border-amber-400/55 bg-amber-500/12 text-amber-200 hover:border-amber-300 hover:bg-amber-500/20'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-white/25 hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              <span aria-hidden="true" className="relative inline-flex items-center text-[13px] leading-none">
                <Trophy
                  className={`h-3.5 w-3.5 shrink-0 ${
                    claimableBounties > 0 || totalVaultClaimables > 0
                      ? 'text-amber-300'
                      : 'text-[var(--text-secondary)]'
                  }`}
                />
              </span>
              <span className="hidden whitespace-nowrap sm:inline">Vault</span>
              {totalVaultClaimables > 0 && (
                <span className="rounded-full bg-amber-400/22 px-1.5 py-0.5 text-[10px] font-black leading-none text-amber-200 ring-1 ring-amber-400/45">
                  ({totalVaultClaimables})
                </span>
              )}
              {claimableBounties > 0 && (
                <span
                  data-testid="bounties-claimable-dot"
                  aria-label={`${claimableBounties} claimable bounties`}
                  className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5"
                >
                  {!reducedMotion && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-80" />
                  )}
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-400 ring-1 ring-[var(--bg-panel)]" />
                </span>
              )}
            </button>

            {vaultOpen && (
              <div
                role="dialog"
                aria-label="VIP Vault and rewards"
                className="absolute right-0 top-11 z-50 w-[min(316px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5 shadow-[0_20px_50px_rgba(0,0,0,0.65)]"
              >
                <div className="flex items-center justify-between border-b border-[var(--border)]/70 pb-2">
                  <div className="flex items-center gap-2">
                    <Crown className="h-4 w-4 shrink-0" style={{ color: activeVipTier.accent }} />
                    <div>
                      <p className="text-xs font-black text-white">VIP Vault</p>
                      <p className="text-[10px] font-bold" style={{ color: activeVipTier.accent }}>
                        {activeVipTier.prestigeLevel > 0
                          ? `Prestige ★${activeVipTier.prestigeLevel}`
                          : activeVipTier.name}{' '}
                        · LV {level}
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/vip"
                    onClick={() => setVaultOpen(false)}
                    className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/5 px-2 py-1 text-[10px] font-bold text-[var(--text-primary)] transition hover:bg-white/10"
                  >
                    Open VIP
                    <ArrowRight className="h-2.5 w-2.5" />
                  </Link>
                </div>

                {/* 10-Min GC Drop */}
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[var(--bg-canvas)] px-2.5 py-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-extrabold text-white">10-Min GC Drop</p>
                    <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                      {rainReady
                        ? `+${PRACTICE_RAIN_GC} GC ready to claim`
                        : `Recharging · ${rainCountdown}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!rainReady}
                    onClick={handleClaimPracticeRain}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-[10px] font-black transition tabular-nums ${
                      rainReady
                        ? 'bg-[#00e701] text-[#04180b] hover:brightness-110'
                        : 'cursor-not-allowed bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    {rainReady ? `+${PRACTICE_RAIN_GC} GC` : rainCountdown}
                  </button>
                </div>

                {/* Ready Bounties Callout */}
                {claimableBounties > 0 && (
                  <Link
                    to="/missions"
                    onClick={() => {
                      playSound('click')
                      setVaultOpen(false)
                    }}
                    className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-400/45 bg-amber-500/14 px-2.5 py-2 transition hover:bg-amber-500/22"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      <div className="min-w-0">
                        <p className="truncate text-[11px] font-black text-amber-200">
                          {claimableBounties} Bount{claimableBounties === 1 ? 'y' : 'ies'} Ready!
                        </p>
                        <p className="text-[10px] text-amber-100/75">
                          Claim GC rewards in Live Challenges
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  </Link>
                )}

                {/* Ready Quests */}
                {readyQuests.length > 0 && (
                  <div className="mt-2 space-y-1.5">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                        Ready Quests ({readyQuests.length})
                      </span>
                      <Link
                        to="/missions"
                        onClick={() => setVaultOpen(false)}
                        className="text-[10px] font-bold text-[var(--accent-primary)] hover:underline"
                      >
                        View all →
                      </Link>
                    </div>
                    {readyQuests.slice(0, 2).map((mission) => (
                      <div
                        key={`${mission.track}:${mission.id}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-emerald-400/25 bg-emerald-500/8 px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[11px] font-bold text-white">{mission.title}</p>
                          <p className="text-[10px] font-bold text-emerald-300 tabular-nums">
                            +{formatCompactGc(mission.rewardGc)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleClaimQuestFromVault(mission)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#00e701] px-2 py-1 text-[10px] font-black text-[#04180b] hover:brightness-110"
                        >
                          <Gift className="h-3 w-3" />
                          Claim
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Quick Footer Links */}
                <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-[var(--border)]/70 pt-2">
                  <Link
                    to="/vip"
                    onClick={() => setVaultOpen(false)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
                  >
                    <Crown className="h-3.5 w-3.5 text-amber-300" />
                    VIP Club
                  </Link>
                  <Link
                    to="/missions"
                    onClick={() => setVaultOpen(false)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
                  >
                    <Target className="h-3.5 w-3.5 text-[#00e701]" />
                    Challenges
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* Live Floor Drawer toggle */}
          {onToggleChat && (
            <button
              type="button"
              onClick={() => {
                playSound('click')
                onToggleChat()
              }}
              aria-label={chatOpen ? 'Close live casino floor' : 'Open live casino floor and GC rain'}
              aria-pressed={chatOpen}
              title={rainReady ? 'Live Floor · GC Rain Ready (+250 GC)' : 'Live Casino Floor'}
              className={`relative hidden h-9 w-9 place-items-center rounded-lg transition sm:grid ${
                chatOpen
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--accent-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              {chatUnread > 0 && !chatOpen ? (
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--accent-primary)] px-1 text-[9px] font-black text-[var(--accent-primary-ink)]">
                  {chatUnread > 9 ? '9+' : chatUnread}
                </span>
              ) : chatOpen ? (
                <span className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)]" />
              ) : null}
            </button>
          )}

          {/* Subtle Desktop Hotkey Cheat Sheet (?) Trigger */}
          <button
            type="button"
            data-testid="hotkey-cheatsheet-btn"
            onClick={() => {
              playSound('click')
              openHotkeyCheatsheet()
            }}
            aria-label="Open keyboard hotkey guide (?)"
            title="Keyboard Hotkeys (?)"
            className="hidden h-9 w-9 place-items-center rounded-lg border border-transparent text-[var(--text-secondary)] transition hover:border-white/15 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:grid"
          >
            <span className="grid h-5 w-5 place-items-center rounded border border-current/45 font-mono text-[11px] font-black leading-none">
              ?
            </span>
          </button>

          {/* Optional fairness button */}
          {onFairness && (
            <button
              type="button"
              onClick={onFairness}
              aria-label="Verify fairness"
              title="Verify Provable Fairness"
              className="hidden h-9 w-9 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent-primary)] lg:grid"
            >
              <ShieldCheck className="h-4 w-4" />
            </button>
          )}

          {/* 1-Tap Profile Passport Link */}
          <Link
            to="/profile"
            onClick={() => playSound('click')}
            aria-label={`Profile Passport · ${displayName}`}
            title={`${displayName} · Profile Passport`}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-1.5 transition sm:h-9 sm:px-2 ${
              location.pathname.startsWith('/profile')
                ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/14 text-white'
                : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-white/25 hover:bg-[var(--bg-surface-hover)]'
            }`}
          >
            <img
              src={profileAvatar.src}
              alt=""
              className="h-5 w-5 shrink-0 rounded-full border object-cover sm:h-6 sm:w-6"
              style={{ borderColor: profileAvatar.accentHex }}
            />
            <span className="hidden max-w-[84px] truncate text-xs font-extrabold xl:inline">
              {displayName}
            </span>
          </Link>

          {/* Settings Link */}
          <Link
            to="/settings"
            aria-label="Settings"
            title="Settings"
            className={`hidden h-9 w-9 place-items-center rounded-lg transition sm:grid ${
              location.pathname.startsWith('/settings')
                ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings className="h-4 w-4" />
          </Link>
        </div>
        </div>
      </header>

      {/* 1-Tap Mobile Game Quick-Hopper Sheet (< md on playable game routes) */}
      <AnimatePresence>
        {isGameRoute && quickHopperOpen && (
          <motion.div
            key="mobile-quick-hopper-backdrop"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={() => setQuickHopperOpen(false)}
            className="fixed inset-x-0 bottom-0 top-11 z-[60] bg-black/68 backdrop-blur-xs md:hidden"
          >
            <motion.div
              key="mobile-quick-hopper-sheet"
              data-testid="mobile-quick-hopper"
              role="dialog"
              aria-modal="true"
              aria-label="Mobile game quick-hopper"
              initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0.9, y: -14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -12 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="mx-2 mt-1.5 overflow-x-clip rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/98 p-3 shadow-[0_18px_48px_rgba(0,0,0,0.72)] backdrop-blur-xl"
            >
              {/* Category Tabs: Recent | Hot | Slots | Live | CS2 */}
              <div className="flex items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Quick-hopper categories"
                  className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
                >
                  {(
                    [
                      { id: 'recent', label: 'Recent' },
                      { id: 'hot', label: 'Hot' },
                      { id: 'slots', label: 'Slots' },
                      { id: 'live', label: 'Live' },
                      { id: 'cs2', label: 'CS2' },
                    ] as const
                  ).map((tab) => {
                    const active = quickHopperTab === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          playSound('click')
                          triggerHaptic('tap')
                          setQuickHopperTab(tab.id)
                        }}
                        className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-black transition ${
                          active
                            ? 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)]/18 text-[var(--accent-primary)]'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {tab.id === 'hot' && <Flame className="h-3 w-3 text-amber-300" />}
                        {tab.label}
                      </button>
                    )
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setQuickHopperOpen(false)}
                  aria-label="Close quick-hopper"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* 1-Tap Game Pills Grid */}
              <div className="mt-2.5 grid max-h-[44dvh] grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
                {quickHopperGames.map((game) => {
                  const isCurrent = location.pathname === game.route
                  return (
                    <button
                      key={game.slug}
                      type="button"
                      onClick={() => {
                        playSound('click')
                        triggerHaptic('tap')
                        setQuickHopperOpen(false)
                        if (!isCurrent) navigate(game.route)
                      }}
                      className={`flex min-w-0 items-center gap-2 rounded-xl border p-1.5 text-left transition active:scale-[0.98] ${
                        isCurrent
                          ? 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)]/14'
                          : 'border-[var(--border)] bg-[var(--bg-surface)] hover:border-white/25'
                      }`}
                    >
                      <img
                        src={game.cover}
                        alt=""
                        loading="lazy"
                        className="h-9 w-7 shrink-0 rounded-md bg-[var(--bg-canvas)] object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-extrabold text-[var(--text-primary)]">
                          {game.title}
                        </p>
                        <p className="truncate text-[9.5px] font-bold text-[var(--accent-primary)] tabular-nums">
                          {game.maxWin ? `Max ${game.maxWin}` : `${game.rtpPct.toFixed(1)}% RTP`}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* Browse All 79 Games Trigger -> Opens Full MobileBrowseSheet */}
              <div className="mt-2.5 border-t border-[var(--border)]/70 pt-2">
                <button
                  type="button"
                  onClick={handleOpenMobileBrowse}
                  className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] text-xs font-extrabold text-[var(--text-primary)] transition active:scale-[0.99] hover:border-[var(--accent-primary)]/50"
                >
                  <Grid3X3 className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                  <span>Browse All {GAME_CATALOG.length} Games</span>
                  <ArrowRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* GC Wallet Modal */}
      {walletOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="GC Wallet"
          onClick={(event) => {
            if (event.target === event.currentTarget) setWalletOpen(false)
          }}
        >
          <div className="gampo-glass w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-panel)] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <GcCoinBadge size="lg" />
                <div>
                  <h2 className="text-base font-bold text-[var(--text-primary)]">GC Wallet</h2>
                  <p className="text-[11px] text-[var(--text-muted)]">Virtual GC balance manager</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWalletOpen(false)}
                aria-label="Close GC wallet modal"
                className="grid h-8 w-8 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              {/* Current Balance Card */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Balance
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-primary)]/10 px-2 py-0.5 text-[10px] font-bold text-[var(--accent-primary)]">
                    <Sparkles className="h-3 w-3" /> Virtual GC
                  </span>
                </div>
                <p className="mt-1.5 text-3xl font-extrabold text-[var(--text-primary)] tabular-nums">
                  {formatCredits(balance)}
                </p>
                <p className="mt-2 text-[11px] leading-4 text-[var(--text-muted)]">
                  Virtual GC only. No real money, accounts, or payouts.
                </p>
              </div>

              {/* Quick Refill Buttons */}
              <div>
                <p className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">Quick Refill</p>
                <div className="grid grid-cols-3 gap-2">
                  {[500, 2500, 10000].map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      onClick={() => handleQuickGrant(amount)}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent-primary)] tabular-nums"
                    >
                      +{amount.toLocaleString('en-US')} GC
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom Grant */}
              <div>
                <label htmlFor="custom-gc-grant" className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]">
                  Custom GC Refill
                </label>
                <div className="flex gap-2">
                  <div className="flex flex-1 items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 focus-within:border-[var(--accent-secondary)]">
                    <input
                      id="custom-gc-grant"
                      type="number"
                      min={1}
                      max={1000000}
                      value={customGrant}
                      onChange={(event) => setCustomGrant(event.target.value)}
                      className="w-full bg-transparent py-2.5 text-sm font-bold text-[var(--text-primary)] outline-none tabular-nums"
                    />
                    <span className="text-xs font-bold text-[var(--accent-gold)]">GC</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCustomGrant}
                    className="gampo-cta-primary rounded-lg px-4 py-2.5 text-xs font-extrabold whitespace-nowrap"
                  >
                    Add GC
                  </button>
                </div>
              </div>

              {/* Reset Balance */}
              <button
                type="button"
                onClick={handleReset}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--accent-danger)]/60 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Balance to {STARTING_BALANCE.toLocaleString('en-US')} GC
              </button>

              <div aria-live="polite" className="flex min-h-[34px] items-center">
                {walletNotice ? (
                  <p className="w-full rounded-lg border border-[var(--accent-primary)]/30 bg-[var(--accent-primary)]/10 px-3 py-1.5 text-xs font-medium text-[var(--accent-primary)]">
                    {walletNotice}
                  </p>
                ) : (
                  <span className="sr-only">Ready</span>
                )}
              </div>

              {/* Recent Ledger */}
              <div className="border-t border-[var(--border)] pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Recent Ledger
                  </h3>
                  <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                    {history.length} total
                  </span>
                </div>
                {recentLedger.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 py-5 text-center text-xs text-[var(--text-muted)]">
                    No rounds recorded yet.
                  </p>
                ) : (
                  <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                    {recentLedger.map((entry) => {
                      const positive = entry.amount >= 0
                      return (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between rounded-lg bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[var(--text-primary)]">
                              {ledgerLabel(entry)}
                            </p>
                            <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                              {new Date(entry.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 font-bold tabular-nums ${
                              positive ? 'text-[var(--accent-primary)]' : 'text-[var(--accent-danger)]'
                            }`}
                          >
                            {positive ? '+' : ''}
                            {formatCredits(entry.amount)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
