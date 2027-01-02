import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Award,
  BookmarkCheck,
  BookOpen,
  ChevronRight,
  Film,
  Flame,
  Gift,
  Layers,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  X,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { BigWinOverlay, FairnessModal, LiveBetsTable } from '../../ui'
import { BonusHuntDrawer } from '../../ui/BonusHuntDrawer'
import {
  DEFAULT_AUTO_SPIN_CONFIG,
  SlotCinemaConsole,
  type AutoSpinConfig,
} from '../../ui/SlotCinemaConsole'
import { bgmEngine, playSound } from '../../core/audio'
import {
  bonusHuntStore,
  useBonusHuntStore,
  type QueuedBonusEntry,
  type RecordedReplay,
} from '../../core/bonusHuntStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { progressionStore } from '../../core/progressionStore'
import { nextInt, verifyRoll } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import {
  evaluateSlot,
  getSlotTemplate,
  PixiSlotCabinet,
  type PixiSlotCabinetHandle,
  type SlotEvaluation,
  type SlotSpinSpeed,
  type SlotTemplateId,
} from '../../engines/slot'
import {
  chooseBookSpecialSymbol,
  clampBonusPayout,
  parseSlotMaxWin,
  SLOT_FS_GLOBAL_MULT_CAP,
  type SlotUniqueEvent,
  type SpinSlotOptions,
} from '../../engines/slot/slotMath'
import type { FeatureBuyTier } from '../../engines/slot/slotTemplates'

const TEMPLATE_ID = 'tome-of-life' as const

type TomeChapterMode = 'radiant-bloom' | 'blood-moon'

const TOME_CHAPTER_MODES: ReadonlyArray<{
  id: TomeChapterMode
  label: string
  badge: string
  accentHex: string
  summary: string
}> = [
  {
    id: 'radiant-bloom',
    label: 'Radiant Bloom',
    badge: 'HIGH-HIT · 2-REEL EXPAND',
    accentHex: '#fbbf24',
    summary: 'Lowers the Book expanding threshold to 2+ reels even for rank symbols for frequent full-reel hits.',
  },
  {
    id: 'blood-moon',
    label: 'Blood Moon',
    badge: '3× ARCANE MULTIPLIER',
    accentHex: '#f43f5e',
    summary: 'Unleashes a 3× Arcane Multiplier on every winning Free Spin across the entire chapter.',
  },
]

type BonusBanner = {
  kind: 'intro' | 'recap'
  badge: string
  title: string
  subtitle: string
  detail?: string
  nextHuntEntry?: QueuedBonusEntry | null
}

type TomePreBonusOffer = {
  freeSpins: number
  startMultiplier: number
  chosenSymbolId: string
  chosenSymbolLabel: string
  stakeGc: number
  triggerCostGc: number
  basePayoutGc: number
}

type ChestReward = {
  label: string
  extraSpins: number
  extraMult: number
  major: boolean
}

function rollTomePreBonusChest(chestIndex: number, sequence: number): ChestReward {
  const pick = nextInt(`slot:prebonus-chest:${TEMPLATE_ID}:${chestIndex}:${sequence}`, 4)
  if (pick === 0) return { label: '+2 Free Spins', extraSpins: 2, extraMult: 0, major: false }
  if (pick === 1) return { label: '+4 Free Spins', extraSpins: 4, extraMult: 0, major: true }
  if (pick === 2) return { label: '+1× Start Multiplier', extraSpins: 0, extraMult: 1, major: false }
  return { label: '+2× Start Multiplier', extraSpins: 0, extraMult: 2, major: true }
}

function slotRouteForId(slotId: string): string {
  if (slotId === 'tome-of-life' || slotId === 'tomeoflife') return '/tome-of-life'
  return `/${slotId}`
}

function buildTomeReplayEvaluation(replay: RecordedReplay): SlotEvaluation {
  const tpl = getSlotTemplate(TEMPLATE_ID)
  const seed = replay.seed || replay.id
  const fairness = {
    serverSeedHash: seed.padEnd(16, '0'),
    clientSeed: 'replay-theater',
    nonce: Math.max(1, Math.floor(verifyRoll(seed, 'tome-replay-nonce', 1, TEMPLATE_ID) * 9999)),
    roll: verifyRoll(seed, 'tome-replay-roll', 1, TEMPLATE_ID),
    game: 'tomeoflife' as const,
    digest: seed,
    verifiedAt: replay.timestamp,
  }

  let grid: string[][]
  let reelHeights: number[]
  if (replay.snapshot && replay.snapshot.grid.length === tpl.reels) {
    grid = replay.snapshot.grid.map((col) => [...col])
    reelHeights = replay.snapshot.reelHeights.length === tpl.reels
      ? [...replay.snapshot.reelHeights]
      : Array.from({ length: tpl.reels }, () => tpl.rows)
  } else {
    const heroSym = tpl.symbols.find((s) => s.id.endsWith('-hero')) ?? tpl.symbols[0]
    const wildSym = tpl.symbols.find((s) => s.kind === 'wild') ?? heroSym
    reelHeights = Array.from({ length: tpl.reels }, () => tpl.rows)
    grid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => {
        if (row === 1) return col === 2 ? wildSym.id : heroSym.id
        const r = verifyRoll(seed, 'tome-replay-cell', col * 7 + row + 1, TEMPLATE_ID)
        return tpl.symbols[Math.floor(r * tpl.symbols.length) % tpl.symbols.length].id
      }),
    )
  }

  const baseEval = evaluateSlot(TEMPLATE_ID, grid, replay.stakeGc, fairness, {
    reelHeights,
    allowCascades: false,
  })
  return {
    ...baseEval,
    stake: replay.stakeGc,
    totalPayout: replay.totalWinGc,
    effectiveMultiplier: replay.totalMult,
  }
}

function makeResult(result: SlotEvaluation, stake: number, sequence: number): BetResult {
  const payout = round2(result.totalPayout)
  return {
    id: `tome-${result.fairness.nonce}-${sequence}`,
    game: 'tomeoflife',
    stake,
    payout,
    net: round2(payout - stake),
    multiplier: stake > 0 ? round2(payout / stake) : 0,
    won: payout > 0,
    nonce: result.fairness.nonce,
    roll: result.fairness.roll,
    fairness: result.fairness,
    createdAt: Date.now(),
    meta: {
      template: TEMPLATE_ID,
      freeSpinsAwarded: result.freeSpinsAwarded,
      scatterCount: result.scatterCount,
      bookSpecialSymbolId: result.bookSpecialSymbolId,
      bookExpandedReels: result.bookExpandedReels,
    },
  }
}

export function TomeOfLifeGame() {
  const navigate = useNavigate()
  const cinemaRef = useRef<HTMLDivElement>(null)
  const cabinetRef = useRef<PixiSlotCabinetHandle>(null)
  const mountedRef = useRef(true)
  const sequenceRef = useRef(0)
  const chargedRef = useRef(false)
  const freeSpinRef = useRef(false)
  const paidSpinPendingRef = useRef<(SpinSlotOptions & { drySpinStreak?: number }) | null>(null)
  const drySpinStreakRef = useRef(0)
  const freeSpinTimerRef = useRef<number | null>(null)
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const uniqueEventTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const roundDebitRef = useRef(0)
  const roundPayoutRef = useRef(0)
  const bonusPlayedRef = useRef(0)
  const peakMultRef = useRef(1)
  const bonusTriggeredRef = useRef(false)
  const activeTierRef = useRef<FeatureBuyTier['id'] | undefined>(undefined)
  const activeHuntBonusIdRef = useRef<string | null>(null)

  const turboMode = useWalletStore((state) => state.turboMode)
  const setTurboMode = useWalletStore((state) => state.setTurboMode)
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const pushToast = useWalletStore((state) => state.pushToast)
  const pinned = useWalletStore((s) => s.pinnedGames.includes('tomeoflife'))
  const togglePinnedGame = useWalletStore((s) => s.togglePinnedGame)

  const collectMode = useBonusHuntStore((s) => s.collectMode)
  const pendingReplay = useBonusHuntStore((s) => s.pendingReplay)
  const openingBonus = useBonusHuntStore((s) =>
    s.openingIndex !== null ? s.queuedBonuses[s.openingIndex] ?? null : null,
  )

  const [stake, setStake] = useState(10)
  const [lastWin, setLastWin] = useState(0)
  const [winPulseKey, setWinPulseKey] = useState(0)
  const [winStreak, setWinStreak] = useState(0)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const [instantMode, setInstantMode] = useState(false)
  const [ante, setAnte] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [freeSpinsLeft, setFreeSpinsLeft] = useState(0)
  const [freeSpinsTotal, setFreeSpinsTotal] = useState(0)
  const [globalMult, setGlobalMult] = useState(1)
  const [bookSpecialSymbolId, setBookSpecialSymbolId] = useState<string | null>(null)
  const [anticipation, setAnticipation] = useState(false)
  const [lastResult, setLastResult] = useState<SlotEvaluation | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<BetResult | null>(null)
  const [paytableOpen, setPaytableOpen] = useState(false)
  const [featureBuyOpen, setFeatureBuyOpen] = useState(false)
  const [bonusHuntOpen, setBonusHuntOpen] = useState(false)
  const [fairnessOpen, setFairnessOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [bonusBanner, setBonusBanner] = useState<BonusBanner | null>(null)
  const [preBonusOffer, setPreBonusOffer] = useState<TomePreBonusOffer | null>(null)
  const [chapter, setChapter] = useState(1)
  const [chapterMode, setChapterMode] = useState<TomeChapterMode | null>(null)
  const chapterModeRef = useRef<TomeChapterMode | null>(null)
  const [activeUniqueEvent, setActiveUniqueEvent] = useState<SlotUniqueEvent | null>(null)
  const [activeReplay, setActiveReplay] = useState<RecordedReplay | null>(null)
  const [replaySpeed, setReplaySpeed] = useState<SlotSpinSpeed>('normal')
  const replayModeRef = useRef(false)
  const bestSpinEvalRef = useRef<SlotEvaluation | null>(null)

  // Smart Auto-Spin state
  const [autoConfig, setAutoConfig] = useState<AutoSpinConfig>(DEFAULT_AUTO_SPIN_CONFIG)
  const [autoActive, setAutoActive] = useState(false)
  const [autoRemaining, setAutoRemaining] = useState<number | null>(null)
  const autoActiveRef = useRef(false)
  const autoConfigRef = useRef<AutoSpinConfig>(DEFAULT_AUTO_SPIN_CONFIG)
  const autoRemainingRef = useRef<number | null>(null)
  const autoNetRef = useRef(0)

  const speed: SlotSpinSpeed = instantMode ? 'instant' : turboMode ? 'turbo' : 'normal'
  const speedRef = useRef<SlotSpinSpeed>(speed)
  useEffect(() => {
    speedRef.current = speed
  }, [speed])

  const template = useMemo(() => getSlotTemplate(TEMPLATE_ID), [])
  const liveRtpPct = oddsBoostedRtp(template.nominalRtpPct, oddsMode)

  const stopAutoSpin = useCallback((reason?: string) => {
    if (autoTimerRef.current) {
      clearTimeout(autoTimerRef.current)
      autoTimerRef.current = null
    }
    const wasActive = autoActiveRef.current
    autoActiveRef.current = false
    autoRemainingRef.current = null
    setAutoActive(false)
    setAutoRemaining(null)
    if (wasActive && reason) {
      pushToast({
        id: `tome-auto-stop-${Date.now()}`,
        title: 'Auto-Spin Stopped',
        message: reason,
        tone: 'info',
        createdAt: Date.now(),
      })
    }
  }, [pushToast])

  const showBanner = useCallback((banner: BonusBanner, durationMs = 3800) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    setBonusBanner(banner)
    if (!banner.nextHuntEntry) {
      bannerTimerRef.current = setTimeout(() => {
        setBonusBanner(null)
        bannerTimerRef.current = null
      }, durationMs)
    }
  }, [])

  const clearBanner = useCallback(() => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    bannerTimerRef.current = null
    setBonusBanner(null)
  }, [])

  const openRulesModal = useCallback(() => {
    setFeatureBuyOpen(false)
    setPaytableOpen(true)
    playSound('click')
  }, [])

  const openFeatureBuyModal = useCallback(() => {
    if (spinning || freeSpinsLeft > 0 || preBonusOffer) return
    setPaytableOpen(false)
    setFeatureBuyOpen(true)
    playSound('click')
  }, [freeSpinsLeft, preBonusOffer, spinning])

  const selectSpeed = useCallback((option: SlotSpinSpeed) => {
    playSound('click')
    if (option === 'instant') {
      setInstantMode(true)
      setTurboMode(true)
    } else if (option === 'turbo') {
      setInstantMode(false)
      setTurboMode(true)
    } else {
      setInstantMode(false)
      setTurboMode(false)
    }
  }, [setTurboMode])

  const handleToggleFullscreen = useCallback(() => {
    const el = cinemaRef.current
    if (!el || typeof document === 'undefined') return
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {})
    } else {
      void el.requestFullscreen?.().catch(() => {})
    }
  }, [])

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (freeSpinTimerRef.current !== null) window.clearTimeout(freeSpinTimerRef.current)
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
      if (uniqueEventTimerRef.current) clearTimeout(uniqueEventTimerRef.current)
      if (autoTimerRef.current) clearTimeout(autoTimerRef.current)
      autoActiveRef.current = false
      bgmEngine.stopBgm()
    }
  }, [])

  // Dynamic Idle -> Bonus BGM Crossfade using games/tomeoflife
  useEffect(() => {
    bgmEngine.setSlotTheme(TEMPLATE_ID, freeSpinsLeft > 0 ? 'bonus' : 'idle')
  }, [freeSpinsLeft])

  const startPaidSpinRef = useRef<(requestedStake: number, options?: { tier?: FeatureBuyTier }) => boolean>(() => false)

  const evaluateAutoContinuation = useCallback((roundStake: number, roundDebit: number, roundPayout: number, bonusTriggered: boolean) => {
    if (!autoActiveRef.current) return
    const cfg = autoConfigRef.current
    autoNetRef.current = round2(autoNetRef.current + (roundPayout - roundDebit))

    if (bonusTriggered && cfg.stopOnBonus) {
      stopAutoSpin('Chapter Free Spins triggered.')
      return
    }
    if (cfg.stopOnBigWin50x && roundStake > 0 && roundPayout >= roundStake * 50) {
      stopAutoSpin(`Big Win ≥ 50× (${formatMultiplier(roundPayout / roundStake)}) reached!`)
      return
    }
    if (cfg.stopOnProfitEnabled && autoNetRef.current >= cfg.stopOnProfitGc) {
      stopAutoSpin(`Profit limit reached (+${formatCredits(autoNetRef.current)}).`)
      return
    }
    if (cfg.stopOnLossEnabled && autoNetRef.current <= -cfg.stopOnLossGc) {
      stopAutoSpin(`Loss limit reached (${formatCredits(autoNetRef.current)}).`)
      return
    }

    if (autoRemainingRef.current !== null) {
      const nextRem = autoRemainingRef.current - 1
      autoRemainingRef.current = nextRem
      setAutoRemaining(nextRem)
      if (nextRem <= 0) {
        stopAutoSpin('Scheduled spins completed.')
        return
      }
    }

    const delay = speedRef.current === 'instant' ? 90 : speedRef.current === 'turbo' ? 220 : 460
    if (autoTimerRef.current) clearTimeout(autoTimerRef.current)
    autoTimerRef.current = setTimeout(() => {
      if (!autoActiveRef.current) return
      const ok = startPaidSpinRef.current(stake)
      if (!ok) stopAutoSpin('Insufficient balance.')
    }, delay)
  }, [stake, stopAutoSpin])

  const launchFreeSpin = useCallback(() => {
    if (!mountedRef.current || spinning || freeSpinsLeft <= 0) return
    setBigWin(null)
    setFreeSpinsLeft((remaining) => Math.max(0, remaining - 1))
    setChapter(nextInt('tome:chapter', 9) + 1)
    freeSpinRef.current = true
    setSpinning(true)
    cabinetRef.current?.spin(speedRef.current, {
      freeSpin: true,
      featureTier: activeTierRef.current,
      persistentMultiplier: globalMult,
      bookSpecialSymbolId: bookSpecialSymbolId ?? undefined,
      chapterMode: chapterModeRef.current ?? undefined,
    })
  }, [bookSpecialSymbolId, freeSpinsLeft, globalMult, spinning])

  useEffect(() => {
    if (freeSpinsLeft <= 0 || spinning || preBonusOffer) return undefined
    const delay = speed === 'instant' ? 80 : speed === 'turbo' ? 220 : 540
    freeSpinTimerRef.current = window.setTimeout(launchFreeSpin, delay)
    return () => {
      if (freeSpinTimerRef.current !== null) window.clearTimeout(freeSpinTimerRef.current)
    }
  }, [freeSpinsLeft, launchFreeSpin, preBonusOffer, speed, spinning])

  useEffect(() => {
    if (!paidSpinPendingRef.current || !spinning || freeSpinRef.current) return
    const spinOpts = paidSpinPendingRef.current
    paidSpinPendingRef.current = null
    cabinetRef.current?.spin(speed, spinOpts)
  }, [speed, spinning, stake])

  // Launch Pre-Bonus Offer (Dual-Chapter Grimoire pick or Mystery Chest reveal)
  const launchPreBonusOffer = useCallback((
    offer: TomePreBonusOffer,
    chestBoost?: ChestReward,
    chosenMode?: TomeChapterMode,
  ) => {
    const resolvedMode: TomeChapterMode = chosenMode ?? chapterModeRef.current ?? 'radiant-bloom'
    const modeSpec = TOME_CHAPTER_MODES.find((m) => m.id === resolvedMode)
    const totalSpins = offer.freeSpins + (chestBoost?.extraSpins ?? 0)
    const startMult = offer.startMultiplier + (chestBoost?.extraMult ?? 0)
    chapterModeRef.current = resolvedMode
    setChapterMode(resolvedMode)
    setPreBonusOffer(null)
    setBookSpecialSymbolId(offer.chosenSymbolId)
    setGlobalMult(startMult)
    setFreeSpinsTotal(totalSpins)
    setFreeSpinsLeft(totalSpins)
    playSound(chestBoost?.major ? 'bigwin' : 'slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: chestBoost
          ? `MYSTERY CHEST · ${modeSpec?.label.toUpperCase() ?? 'CHAPTER'}`
          : `GRIMOIRE · ${modeSpec?.label.toUpperCase() ?? 'CHAPTER FREE SPINS'}`,
        title: chestBoost
          ? `${chestBoost.label} · ${totalSpins} Free Spins`
          : `${modeSpec?.label ?? 'Chapter'} · ${totalSpins} Free Spins`,
        subtitle: `Special: ${offer.chosenSymbolLabel} · ${modeSpec?.badge ?? `${startMult}× Mult`}`,
        detail: modeSpec?.summary ?? 'Expands full-reel and pays non-adjacent across all 5 lines.',
      },
      3200,
    )
  }, [showBanner])

  // Save triggered bonus to Multi-Slot Bonus Hunt
  const bankOfferToBonusHunt = useCallback((offer: TomePreBonusOffer) => {
    bonusHuntStore.getState().addQueuedBonus({
      slotId: TEMPLATE_ID,
      slotTitle: template.title,
      stakeGc: offer.stakeGc,
      freeSpins: offer.freeSpins,
      globalMultiplier: offer.startMultiplier,
      triggerCostGc: offer.triggerCostGc,
    })
    bonusHuntStore.getState().recordSessionSpin({
      slotId: TEMPLATE_ID,
      slotTitle: template.title,
      stakeGc: offer.triggerCostGc,
      winGc: offer.basePayoutGc,
    })
    playSound('chip')
    pushToast({
      id: `tome-hunt-save-${Date.now()}`,
      title: 'Saved to Bonus Hunt',
      message: `${template.title} (${offer.freeSpins} FS @ ${formatCredits(offer.stakeGc)}) banked in your hunt queue.`,
      tone: 'success',
      createdAt: Date.now(),
    })
    setPreBonusOffer(null)
    setBookSpecialSymbolId(null)
    chapterModeRef.current = null
    setChapterMode(null)
    setGlobalMult(1)
    setFreeSpinsLeft(0)
    setFreeSpinsTotal(0)
    evaluateAutoContinuation(offer.stakeGc, offer.triggerCostGc, offer.basePayoutGc, true)
  }, [evaluateAutoContinuation, pushToast, template.title])

  // Auto-open queued Bonus Hunt entry for Tome of Life
  useEffect(() => {
    if (!openingBonus || openingBonus.status !== 'opening') return
    if (openingBonus.slotId !== TEMPLATE_ID && openingBonus.slotId !== 'tomeoflife') return
    if (spinning || freeSpinsLeft > 0 || preBonusOffer || !cabinetRef.current) return

    stopAutoSpin()
    setBigWin(null)
    clearBanner()

    const chosenId = chooseBookSpecialSymbol(TEMPLATE_ID, `hunt-tome-${openingBonus.id}`)
    const chosenLabel = template.symbols.find((s) => s.id === chosenId)?.label ?? 'RELIC'
    playSound('slotBookFlip')

    activeHuntBonusIdRef.current = openingBonus.id
    roundDebitRef.current = 0
    roundPayoutRef.current = 0
    bonusPlayedRef.current = 0
    peakMultRef.current = openingBonus.globalMultiplier
    bonusTriggeredRef.current = true
    activeTierRef.current = undefined

    setStake(openingBonus.stakeGc)
    setBookSpecialSymbolId(chosenId)
    setGlobalMult(openingBonus.globalMultiplier)
    setFreeSpinsTotal(openingBonus.freeSpins)
    setFreeSpinsLeft(openingBonus.freeSpins)
    playSound('slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: 'BONUS HUNT OPENING',
        title: `${template.title} · ${openingBonus.freeSpins} Free Spins`,
        subtitle: `Special: ${chosenLabel} · Stake ${formatCredits(openingBonus.stakeGc)}`,
      },
      3000,
    )
  }, [
    clearBanner,
    freeSpinsLeft,
    openingBonus,
    preBonusOffer,
    showBanner,
    spinning,
    stopAutoSpin,
    template.symbols,
    template.title,
  ])

  const startReplayPlayback = useCallback((replay: RecordedReplay, speedOverride?: SlotSpinSpeed) => {
    if (!cabinetRef.current) return
    stopAutoSpin()
    setBigWin(null)
    clearBanner()
    setPreBonusOffer(null)
    replayModeRef.current = true
    setActiveReplay(replay)
    setStake(replay.stakeGc)
    setLastWin(0)
    setSpinning(true)
    const evalRes = buildTomeReplayEvaluation(replay)
    cabinetRef.current.playReplay(evalRes, speedOverride ?? replaySpeed)
  }, [clearBanner, replaySpeed, stopAutoSpin])

  const exitReplayMode = useCallback(() => {
    replayModeRef.current = false
    setActiveReplay(null)
    setSpinning(false)
  }, [])

  // Auto-consume pendingReplay targeting Tome of Life
  useEffect(() => {
    if (!pendingReplay) return
    if (pendingReplay.slotId !== TEMPLATE_ID && pendingReplay.slotId !== 'tomeoflife') return
    if (spinning || freeSpinsLeft > 0 || preBonusOffer || !cabinetRef.current) return
    const consumed = bonusHuntStore.getState().consumePendingReplay()
    if (!consumed) return
    startReplayPlayback(consumed)
  }, [freeSpinsLeft, pendingReplay, preBonusOffer, spinning, startReplayPlayback])

  const startPaidSpin = useCallback((
    requestedStake: number,
    options?: {
      tier?: FeatureBuyTier
    },
  ): boolean => {
    setBigWin(null)
    clearBanner()
    setFeatureBuyOpen(false)
    setPaytableOpen(false)

    if (spinning || freeSpinsLeft > 0 || preBonusOffer || activeReplay || !cabinetRef.current) {
      return false
    }
    const safeStake = round2(Math.max(0.5, Number.isFinite(requestedStake) ? requestedStake : 1))
    const tier = options?.tier
    const boostTier = template.featureBuyTiers.find((t) => t.id === 'boost')
    const costMult = tier ? tier.costMultiplier : ante ? (boostTier?.costMultiplier ?? 1.5) : 1
    const debit = round2(safeStake * costMult)

    if (!placeStake(debit, 'tomeoflife')) {
      playSound('lose')
      pushToast({
        id: `tome-balance-${Date.now()}`,
        title: 'Spin paused',
        message: 'Balance is too low for that bet.',
        tone: 'warning',
        createdAt: Date.now(),
      })
      return false
    }

    const startMult = tier?.startMultiplier ?? 1
    const tierId: FeatureBuyTier['id'] | undefined = tier?.id ?? (ante ? 'boost' : undefined)
    roundDebitRef.current = debit
    roundPayoutRef.current = 0
    bonusPlayedRef.current = 0
    peakMultRef.current = startMult
    bonusTriggeredRef.current = false
    activeTierRef.current = tierId
    activeHuntBonusIdRef.current = null
    bestSpinEvalRef.current = null

    setStake(safeStake)
    setGlobalMult(startMult)
    setBookSpecialSymbolId(null)
    chapterModeRef.current = null
    setChapterMode(null)
    setFreeSpinsTotal(0)
    paidSpinPendingRef.current = {
      featureTier: tierId,
      guaranteedScatters: tier?.guaranteedScatters ?? 0,
      persistentMultiplier: startMult,
      drySpinStreak: drySpinStreakRef.current,
    }
    chargedRef.current = true
    freeSpinRef.current = false
    setSpinning(true)
    setAnticipation(false)
    playSound('chip')
    return true
  }, [activeReplay, ante, clearBanner, freeSpinsLeft, placeStake, preBonusOffer, pushToast, spinning, template.featureBuyTiers])

  useEffect(() => {
    startPaidSpinRef.current = startPaidSpin
  }, [startPaidSpin])

  const handlePrimarySpin = useCallback(() => {
    setBigWin(null)
    if (activeReplay) {
      if (spinning) {
        cabinetRef.current?.slamStop()
      } else {
        startReplayPlayback(activeReplay)
      }
      return
    }
    if (preBonusOffer) {
      launchPreBonusOffer(preBonusOffer)
      return
    }
    if (spinning) {
      cabinetRef.current?.slamStop()
      return
    }
    startPaidSpin(stake)
  }, [activeReplay, launchPreBonusOffer, preBonusOffer, spinning, stake, startPaidSpin, startReplayPlayback])

  const handleStartAuto = useCallback((cfg: AutoSpinConfig) => {
    if (spinning || freeSpinsLeft > 0 || preBonusOffer || activeReplay) return
    setAutoConfig(cfg)
    autoConfigRef.current = cfg
    autoActiveRef.current = true
    autoNetRef.current = 0
    const initialCount = cfg.count === 'infinite' ? null : cfg.count
    autoRemainingRef.current = initialCount
    setAutoActive(true)
    setAutoRemaining(initialCount)
    const ok = startPaidSpin(stake)
    if (!ok) stopAutoSpin('Insufficient balance.')
  }, [freeSpinsLeft, preBonusOffer, spinning, stake, startPaidSpin, stopAutoSpin])

  const handleBuyTier = useCallback((tier: FeatureBuyTier) => {
    stopAutoSpin()
    if (tier.id === 'boost') {
      setAnte(true)
      setFeatureBuyOpen(false)
      startPaidSpin(stake, { tier })
      return
    }
    startPaidSpin(stake, { tier })
  }, [stake, startPaidSpin, stopAutoSpin])

  // Spacebar: spin when idle, start bonus on pre-bonus card, or slam-stop mid-spin
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
        return
      }
      const target = event.target as HTMLElement | null
      if (target) {
        const tag = target.tagName
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          tag === 'BUTTON' ||
          target.isContentEditable
        ) {
          return
        }
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      setBigWin(null)
      if (preBonusOffer) {
        launchPreBonusOffer(preBonusOffer)
      } else if (spinning) {
        cabinetRef.current?.slamStop()
      } else if (activeReplay) {
        startReplayPlayback(activeReplay)
      } else if (freeSpinsLeft === 0 && !autoActiveRef.current) {
        cabinetRef.current?.slamStop()
        startPaidSpin(stake)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [activeReplay, freeSpinsLeft, launchPreBonusOffer, preBonusOffer, spinning, stake, startPaidSpin, startReplayPlayback])

  const handleSpinComplete = useCallback((result: SlotEvaluation) => {
    // Deterministic Replay Mode: NEVER credit or deduct GC or pollute session telemetry
    if (replayModeRef.current) {
      setSpinning(false)
      setLastResult(result)
      setLastWin(round2(result.totalPayout))
      setWinPulseKey((k) => k + 1)
      return
    }

    const isPaidRound = chargedRef.current
    const isFreeRound = freeSpinRef.current
    if (!isPaidRound && !isFreeRound) return
    chargedRef.current = false
    freeSpinRef.current = false
    setSpinning(false)
    setLastResult(result)
    setAnticipation(result.scatterCount >= 2 && result.freeSpinsAwarded === 0)

    const rawPayout = round2(result.totalPayout)
    const roundMaxWinCap = round2(stake * parseSlotMaxWin(template.maxWin))
    const capCheck = clampBonusPayout(roundPayoutRef.current, rawPayout, roundMaxWinCap)
    const payout = capCheck.effectivePayout
    const hitMaxWinCap = capCheck.hitCap
    roundPayoutRef.current = capCheck.nextRoundPayout
    const clampedResult: SlotEvaluation =
      payout !== rawPayout ? { ...result, totalPayout: payout } : result
    peakMultRef.current = Math.max(peakMultRef.current, clampedResult.effectiveMultiplier)
    if (!bestSpinEvalRef.current || payout >= bestSpinEvalRef.current.totalPayout) {
      bestSpinEvalRef.current = clampedResult
    }

    const triggeredBonus = result.freeSpinsAwarded > 0 || Boolean(result.bonusTriggered)
    if (!isFreeRound) {
      if (payout <= 0 && !triggeredBonus) {
        drySpinStreakRef.current += 1
      } else {
        drySpinStreakRef.current = 0
      }
    } else {
      drySpinStreakRef.current = 0
    }
    if (payout > 0) {
      setWinStreak((s) => s + 1)
    } else if (!triggeredBonus) {
      setWinStreak(0)
    }

    if (result.uniqueEvent) {
      if (uniqueEventTimerRef.current) clearTimeout(uniqueEventTimerRef.current)
      setActiveUniqueEvent(result.uniqueEvent)
      uniqueEventTimerRef.current = setTimeout(() => {
        setActiveUniqueEvent(null)
        uniqueEventTimerRef.current = null
      }, 3600)
    }

    if (payout > 0) {
      setLastWin(payout)
      setWinPulseKey((k) => k + 1)
    } else if (!isFreeRound) {
      setLastWin(0)
    }

    if (isFreeRound) {
      bonusPlayedRef.current += 1
      if (payout > 0) {
        setGlobalMult((m) => Math.min(SLOT_FS_GLOBAL_MULT_CAP, m + 1))
      }
      if (result.bookExpandedReels && result.bookExpandedReels.length > 0) {
        playSound('slotBookFlip', { step: result.bookExpandedReels.length })
      }
    }

    if (payout >= stake * 10) {
      playSound('bigwin')
    } else if (payout > 0) {
      playSound('slotWinLine', { step: bonusPlayedRef.current })
    }

    const entry = makeResult(clampedResult, isFreeRound ? 0 : stake, sequenceRef.current++)
    setResults((current) => [entry, ...current].slice(0, 8))
    creditReturn(payout, 'tomeoflife', {
      template: TEMPLATE_ID,
      freeSpin: isFreeRound,
      multiplier: clampedResult.effectiveMultiplier,
      bookSpecialSymbolId: clampedResult.bookSpecialSymbolId,
      maxWinCapHit: hitMaxWinCap,
    })
    if (hitMaxWinCap && freeSpinsLeft > 0) {
      setFreeSpinsLeft(0)
      showBanner(
        {
          kind: 'recap',
          badge: `MAX WIN CAP · ${template.maxWin}`,
          title: `${formatCredits(roundPayoutRef.current)} MAX WIN`,
          subtitle: `Maximum round cap (${template.maxWin}) reached — chapter complete!`,
        },
        3600,
      )
    }
    // Zero modal stacking: >= 15x uses PixiSlotCabinet's extended 4-tier Beat 4 celebration
    if (payout >= stake * 10 && payout < stake * 15) setBigWin(entry)

    if (result.freeSpinsAwarded > 0 && !hitMaxWinCap) {
      bonusTriggeredRef.current = true
      let chosenId = bookSpecialSymbolId
      if (!chosenId) {
        chosenId = chooseBookSpecialSymbol(TEMPLATE_ID, `tome-book-${sequenceRef.current}`)
        setBookSpecialSymbolId(chosenId)
        playSound('slotBookFlip')
      }
      const chosenLabel = template.symbols.find((s) => s.id === chosenId)?.label ?? 'RELIC'

      // Retrigger during active Free Spins adds directly
      if (isFreeRound) {
        setFreeSpinsTotal((curr) => curr + result.freeSpinsAwarded)
        setFreeSpinsLeft((current) => current + result.freeSpinsAwarded)
        playSound('slotBonusIntro')
        showBanner(
          {
            kind: 'intro',
            badge: 'CHAPTER RETRIGGER!',
            title: `+${result.freeSpinsAwarded} Extra Free Spins`,
            subtitle: `Special Expanding Symbol: ${chosenLabel}`,
          },
          2600,
        )
        return
      }

      // Initial Free Spins trigger -> Pre-Bonus Pick / Mystery Chest / Bonus Hunt Collect
      const offer: TomePreBonusOffer = {
        freeSpins: result.freeSpinsAwarded,
        startMultiplier: Math.max(1, globalMult),
        chosenSymbolId: chosenId,
        chosenSymbolLabel: chosenLabel,
        stakeGc: stake,
        triggerCostGc: roundDebitRef.current,
        basePayoutGc: roundPayoutRef.current,
      }

      const isCollectMode = bonusHuntStore.getState().collectMode
      if (autoActiveRef.current) {
        if (autoConfigRef.current.stopOnBonus) {
          stopAutoSpin('Chapter Free Spins triggered!')
          setPreBonusOffer(offer)
          return
        }
        if (isCollectMode) {
          bankOfferToBonusHunt(offer)
          return
        }
        launchPreBonusOffer(offer)
        return
      }

      playSound('slotBonusIntro')
      setPreBonusOffer(offer)
      return
    }

    if (freeSpinsLeft <= 0) {
      bonusHuntStore.getState().recordSessionSpin({
        slotId: TEMPLATE_ID,
        slotTitle: template.title,
        stakeGc: roundDebitRef.current,
        winGc: roundPayoutRef.current,
      })

      // Auto-record Replay Hall entry when total round/bonus return >= 20x
      if (stake > 0 && roundPayoutRef.current >= stake * 20) {
        const bestEval = bestSpinEvalRef.current ?? result
        bonusHuntStore.getState().recordReplay({
          slotId: TEMPLATE_ID,
          slotTitle: template.title,
          seed: bestEval.fairness.digest || `tome-${Date.now().toString(36)}`,
          stakeGc: stake,
          totalMult: round2(roundPayoutRef.current / stake),
          totalWinGc: round2(roundPayoutRef.current),
          bonusMode: bonusPlayedRef.current > 0 ? 'Chapter Free Spins' : undefined,
          snapshot: {
            grid: bestEval.grid,
            reelHeights: bestEval.reelHeights,
            effectiveMultiplier: bestEval.effectiveMultiplier,
            freeSpinsAwarded: bestEval.freeSpinsAwarded,
          },
        })
      }

      let nextHuntEntry: QueuedBonusEntry | null = null
      if (activeHuntBonusIdRef.current) {
        bonusHuntStore.getState().recordOpenedBonus(activeHuntBonusIdRef.current, roundPayoutRef.current)
        nextHuntEntry = bonusHuntStore.getState().advanceOpening()
        activeHuntBonusIdRef.current = null
      }

      if (bonusPlayedRef.current > 0) {
        setLastWin(round2(roundPayoutRef.current))
        setWinPulseKey((k) => k + 1)
        showBanner(
          {
            kind: 'recap',
            badge: nextHuntEntry ? 'BONUS HUNT OPENED' : 'CHAPTER RECAP',
            title: `${formatCredits(roundPayoutRef.current)} Won`,
            subtitle: `${bonusPlayedRef.current} Free Spins · Peak ${formatMultiplier(peakMultRef.current)}`,
            detail: nextHuntEntry
              ? `Next queued bonus: ${nextHuntEntry.slotTitle}`
              : 'All virtual GC returns credited.',
            nextHuntEntry,
          },
          4800,
        )
        if (roundPayoutRef.current >= stake * 10) {
          playSound('slotCoinShower')
        }
        setBookSpecialSymbolId(null)
        chapterModeRef.current = null
        setChapterMode(null)
        setGlobalMult(1)
        setFreeSpinsTotal(0)
      }

      evaluateAutoContinuation(
        stake,
        roundDebitRef.current,
        roundPayoutRef.current,
        bonusTriggeredRef.current,
      )
    }
  }, [
    bankOfferToBonusHunt,
    bookSpecialSymbolId,
    creditReturn,
    evaluateAutoContinuation,
    freeSpinsLeft,
    globalMult,
    launchPreBonusOffer,
    showBanner,
    stake,
    stopAutoSpin,
    template.symbols,
    template.title,
  ])

  const handleJumpToSlot = useCallback((nextId: SlotTemplateId) => {
    if (nextId === TEMPLATE_ID) return
    navigate(slotRouteForId(nextId))
  }, [navigate])

  const boostTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'boost'),
    [template.featureBuyTiers],
  )
  const standardTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'standard') ?? template.featureBuyTiers[1],
    [template.featureBuyTiers],
  )
  const quickBuyPreviewDebit = round2(stake * (standardTier?.costMultiplier ?? 80))
  const chosenSpecialLabel = bookSpecialSymbolId
    ? template.symbols.find((s) => s.id === bookSpecialSymbolId)?.label ?? 'RELIC'
    : null

  return (
    <div className="min-h-screen overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <main className="mx-auto max-w-[1440px] px-3 py-3 sm:px-5 lg:px-6">
        {/* Top Cinema Breadcrumb & Slot Header Bar (Non-wrapping single row — zero stage shift!) */}
        <header className="mb-2 flex min-h-[52px] flex-nowrap items-center justify-between gap-2 rounded-2xl border border-violet-400/35 bg-[var(--bg-panel)]/90 px-3.5 py-1.5 shadow-lg backdrop-blur-md">
          <div className="no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto">
            <Link
              to="/"
              title="Back to GamPo Lobby"
              className="inline-flex shrink-0 items-center rounded-md py-0.5 transition hover:opacity-90"
            >
              <span className="gampo-wordmark text-[20px]">GamPo</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <Link
              to="/slots-lobby"
              className="shrink-0 text-xs font-bold text-[var(--text-secondary)] transition hover:text-[var(--accent-gold)]"
            >
              Slots
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <h1 className="shrink-0 whitespace-nowrap text-sm font-black text-[var(--text-primary)] sm:text-base">
              {template.title}
            </h1>
            <span className="shrink-0 whitespace-nowrap rounded-md bg-violet-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-violet-200">
              Chapter {chapter} · Book Expand
            </span>
            <span
              title={template.uniqueTwistDesc}
              className="shrink-0 whitespace-nowrap rounded-md border border-violet-400/50 bg-violet-500/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-violet-200"
            >
              ✦ {template.uniqueTwistBadge}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-gold)]">
              Max {template.maxWin}
            </span>
            <span
              className="hidden shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-bold tabular-nums sm:inline"
              style={{
                borderColor: `${oddsCfg.accentHex}55`,
                background: `${oddsCfg.accentHex}18`,
                color: oddsCfg.accentHex,
              }}
            >
              {liveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
            </span>
          </div>

          <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
            {winStreak >= 2 && (
              <span
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-orange-400/65 bg-gradient-to-r from-orange-500/25 via-amber-500/20 to-rose-500/25 px-2.5 py-1 text-[11px] font-black text-amber-200 shadow-[0_0_16px_rgba(251,146,60,0.35)] tabular-nums"
                aria-label={`${winStreak} winning spin streak`}
              >
                🔥 {winStreak}× STREAK
              </span>
            )}

            {collectMode && (
              <button
                type="button"
                onClick={() => setBonusHuntOpen(true)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-400/55 bg-amber-500/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200"
              >
                <BookmarkCheck className="h-3 w-3 text-amber-300" />
                Collect On
              </button>
            )}

            {freeSpinsLeft > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-violet-300/50 bg-violet-500/20 px-2.5 py-1 text-[11px] font-bold text-violet-100 tabular-nums">
                <Flame className="h-3.5 w-3.5 text-fuchsia-300" />
                FS {freeSpinsLeft} · {globalMult}×
              </span>
            )}

            {chosenSpecialLabel && (
              <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-300/50 bg-amber-400/15 px-2.5 py-1 text-[11px] font-black text-amber-200">
                SPECIAL: {chosenSpecialLabel}
              </span>
            )}

            {chapterMode && freeSpinsLeft > 0 && (
              <span
                className="shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider"
                style={{
                  borderColor: chapterMode === 'blood-moon' ? '#f43f5e88' : '#fbbf2488',
                  background: chapterMode === 'blood-moon' ? '#f43f5e24' : '#fbbf2424',
                  color: chapterMode === 'blood-moon' ? '#fda4af' : '#fde68a',
                }}
              >
                {chapterMode === 'blood-moon' ? 'BLOOD MOON 3×' : 'RADIANT BLOOM'}
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                playSound('click')
                togglePinnedGame('tomeoflife')
              }}
              aria-label={pinned ? 'Unpin Tome of Life' : 'Pin Tome of Life'}
              aria-pressed={pinned}
              className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--border)] transition ${
                pinned
                  ? 'bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-gold)]'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${pinned ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => {
                playSound('click')
                setFairnessOpen(true)
              }}
              aria-label="Verify provable fairness"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-[var(--accent-primary)]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Fairness</span>
            </button>
          </div>
        </header>

        {/* FULL-WIDTH 16:9 CINEMA CABINET + WELDED BOTTOM CONSOLE */}
        <section
          ref={cinemaRef}
          aria-label="Tome of Life 16:9 cinema stage"
          className={`overflow-hidden rounded-2xl border border-violet-300/40 bg-[#080412] shadow-2xl ${
            isFullscreen ? 'flex h-screen flex-col justify-between rounded-none border-0' : ''
          }`}
          style={{ boxShadow: '0 0 64px rgba(168, 85, 247, 0.24)' }}
        >
          <div
            onClick={() => {
              if (preBonusOffer) return
              if (spinning) cabinetRef.current?.slamStop()
            }}
            className={`relative w-full overflow-hidden bg-[#080412] ${
              isFullscreen
                ? 'flex-1'
                : 'h-[450px] sm:h-[510px] lg:aspect-[16/9] lg:h-auto lg:max-h-[72vh] lg:min-h-[500px]'
            } ${spinning && !preBonusOffer ? 'cursor-pointer' : ''}`}
          >
            {anticipation && (
              <div
                className="pointer-events-none absolute inset-x-8 top-4 z-20 h-1 animate-pulse bg-gradient-to-r from-transparent via-fuchsia-300 to-transparent shadow-[0_0_22px_rgba(217,70,239,.9)]"
                aria-label="Scatter anticipation beam"
              />
            )}

            <PixiSlotCabinet
              ref={cabinetRef}
              templateId={TEMPLATE_ID}
              stake={stake}
              spinSpeed={speed}
              freeSpins={freeSpinsLeft}
              activeUniqueEvent={!preBonusOffer ? activeUniqueEvent : null}
              globalMultiplier={globalMult}
              bookSpecialSymbolId={bookSpecialSymbolId}
              onSpinComplete={handleSpinComplete}
              onWinCountUp={(val) => setLastWin(round2(val))}
              onMilestoneWin={({ roundKey, multiplier, payoutGc }) => {
                if (replayModeRef.current) return
                const prog = progressionStore.getState() as ReturnType<typeof progressionStore.getState> & {
                  recordMilestoneWin?: (params: {
                    roundKey: string
                    gameSlug: string
                    gameTitle: string
                    multiplier: number
                    payoutGc: number
                  }) => unknown
                }
                prog.recordMilestoneWin?.({
                  roundKey,
                  gameSlug: 'tomeoflife',
                  gameTitle: template.title,
                  multiplier,
                  payoutGc,
                })
              }}
              onOpenFeatureBuy={openFeatureBuyModal}
              cinemaMode={true}
              ariaLabel="Tome of Life five by three slot cabinet"
              className="h-full w-full"
            />

            {/* REPLAY MODE · NO GC DEDUCTED Top Stage Banner */}
            {activeReplay && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute inset-x-3 top-2.5 z-[34] flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-400/70 bg-[#0b071c]/94 px-3.5 py-2 text-xs text-white shadow-[0_0_32px_rgba(139,92,246,0.45)] backdrop-blur-xl"
                role="region"
                aria-label="Tome of Life deterministic replay theater controls"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-violet-500 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                    <Film className="h-3 w-3" />
                    REPLAY MODE · NO GC DEDUCTED
                  </span>
                  <span className="font-black text-amber-300 tabular-nums">
                    {formatMultiplier(activeReplay.totalMult)} · {formatCredits(activeReplay.totalWinGc)}
                  </span>
                  <span className="hidden text-[10px] text-slate-400 sm:inline">
                    Seed #{activeReplay.seed.slice(0, 10)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex rounded-lg border border-white/15 bg-black/50 p-0.5">
                    {(['normal', 'turbo', 'instant'] as const).map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setReplaySpeed(sp)
                        }}
                        className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold capitalize transition ${
                          replaySpeed === sp ? 'bg-violet-500 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={spinning}
                    onClick={() => startReplayPlayback(activeReplay)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-400 px-2.5 py-1 text-[11px] font-black text-slate-950 transition hover:brightness-110 disabled:opacity-40"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Replay
                  </button>
                  <button
                    type="button"
                    onClick={exitReplayMode}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/20"
                  >
                    <X className="h-3 w-3" />
                    Exit
                  </button>
                </div>
              </div>
            )}

            {/* Non-blocking Pre-Bonus Interactive Dual-Chapter Grimoire Card */}
            {preBonusOffer && (
              <div
                className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center"
                role="region"
                aria-label="Tome of Life Dual-Chapter Grimoire Selector"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto w-full max-w-xl rounded-2xl border border-violet-300/75 bg-[#0b0719]/95 p-4 text-white shadow-[0_24px_64px_rgba(0,0,0,0.8)] backdrop-blur-xl"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.22em] text-violet-300">
                        Tome of Life · Dual-Chapter Grimoire Selector
                      </p>
                      <h3 className="mt-0.5 text-lg font-black text-white">
                        Choose Your Grimoire Chapter ({preBonusOffer.freeSpins} Free Spins)
                      </h3>
                      <p className="text-xs font-bold text-amber-300">
                        Special Expanding Symbol: {preBonusOffer.chosenSymbolLabel} · {preBonusOffer.startMultiplier}× Start
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => bankOfferToBonusHunt(preBonusOffer)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition ${
                        collectMode
                          ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_20px_rgba(251,191,36,0.45)] hover:brightness-110'
                          : 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                      }`}
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      Save Hunt
                    </button>
                  </div>

                  {/* Dual-Chapter Grimoire Picker: Radiant Bloom vs Blood Moon */}
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {TOME_CHAPTER_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => launchPreBonusOffer(preBonusOffer, undefined, m.id)}
                        className="flex flex-col justify-between rounded-xl border p-3 text-left transition hover:scale-[1.02]"
                        style={{
                          borderColor: `${m.accentHex}75`,
                          background: `linear-gradient(180deg, ${m.accentHex}24 0%, rgba(11,7,25,0.85) 100%)`,
                        }}
                      >
                        <div>
                          <span
                            className="inline-block rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider"
                            style={{ background: `${m.accentHex}30`, color: m.accentHex }}
                          >
                            {m.badge}
                          </span>
                          <p className="mt-1.5 text-sm font-black text-white">{m.label}</p>
                          <p className="mt-1 text-[10.5px] leading-4 text-slate-300">{m.summary}</p>
                        </div>
                        <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-black uppercase text-emerald-300">
                          <Play className="h-3 w-3 fill-current" />
                          Open {m.label}
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="mt-3 rounded-xl border border-white/10 bg-black/35 p-2.5">
                    <p className="mb-2 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
                      <Gift className="h-3.5 w-3.5" />
                      Or Pick 1 of 3 Mystery Chests (+2/+4 Spins or +1×/+2× Mult)
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {[0, 1, 2].map((chestIdx) => (
                        <button
                          key={chestIdx}
                          type="button"
                          onClick={() => {
                            const reward = rollTomePreBonusChest(chestIdx, sequenceRef.current++)
                            launchPreBonusOffer(preBonusOffer, reward, 'radiant-bloom')
                          }}
                          className="group flex flex-col items-center justify-center rounded-xl border border-amber-400/40 bg-gradient-to-b from-amber-500/20 to-amber-900/15 px-2 py-2 text-center transition hover:scale-[1.03] hover:border-amber-300 hover:bg-amber-400/25"
                        >
                          <Gift className="h-4 w-4 text-amber-300 transition group-hover:scale-110" />
                          <span className="mt-1 text-[11px] font-black text-amber-100">
                            Chest {chestIdx + 1}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Unique twist toast now renders inside PixiSlotCabinet Left Wing below the mechanic tower (zero footer overlap) */}

            {/* Non-blocking Bonus Intro / Recap floating banner */}
            {bonusBanner && !preBonusOffer && (
              <div
                className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center"
                role="status"
                aria-live="polite"
              >
                <div
                  onClick={(e) => {
                    e.stopPropagation()
                    clearBanner()
                  }}
                  className="pointer-events-auto flex max-w-lg cursor-pointer items-center gap-3 rounded-2xl border border-violet-300/70 bg-[#0b0719]/94 px-4 py-2.5 shadow-2xl backdrop-blur-md transition hover:scale-[1.01]"
                >
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-500/25 text-violet-200">
                    {bonusBanner.kind === 'intro' ? <Sparkles className="h-4 w-4" /> : <Award className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-black uppercase tracking-[.18em] text-violet-300">
                      {bonusBanner.badge}
                    </p>
                    <p className="truncate text-sm font-black text-white">{bonusBanner.title}</p>
                    <p className="truncate text-[11px] text-slate-300">{bonusBanner.subtitle}</p>
                    {bonusBanner.detail && (
                      <p className="truncate text-[10px] text-slate-400">{bonusBanner.detail}</p>
                    )}
                  </div>
                  {bonusBanner.nextHuntEntry && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        const next = bonusBanner.nextHuntEntry
                        clearBanner()
                        if (next) navigate(slotRouteForId(next.slotId))
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-black text-slate-950 hover:brightness-110"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      Open Next
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Dismiss banner"
                    onClick={(e) => {
                      e.stopPropagation()
                      clearBanner()
                    }}
                    className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Seamless Docked Bottom AAA Slot Cinema Console */}
          <SlotCinemaConsole
            currentSlotId={TEMPLATE_ID}
            accentHex="#a78bfa"
            balance={balance}
            lastWin={lastWin}
            winPulseKey={winPulseKey}
            stake={stake}
            onStakeChange={setStake}
            ante={ante}
            anteLabel={boostTier?.label ? 'Arcane' : 'Ante'}
            anteMultiplier={boostTier?.costMultiplier ?? 1.5}
            onToggleAnte={() => setAnte((v) => !v)}
            featureBuyCostGc={quickBuyPreviewDebit}
            featureBuyTierCount={template.featureBuyTiers.length}
            onOpenFeatureBuy={openFeatureBuyModal}
            speed={speed}
            onSelectSpeed={selectSpeed}
            spinning={spinning}
            freeSpinsRemaining={freeSpinsLeft}
            freeSpinsTotal={freeSpinsTotal}
            onSpin={handlePrimarySpin}
            onSlamStop={() => cabinetRef.current?.slamStop()}
            onOpenPaytable={openRulesModal}
            onOpenBonusHunt={() => setBonusHuntOpen(true)}
            onSelectSlot={handleJumpToSlot}
            isFullscreen={isFullscreen}
            onToggleFullscreen={handleToggleFullscreen}
            autoActive={autoActive}
            autoRemaining={autoRemaining}
            autoConfig={autoConfig}
            onAutoConfigChange={(next) => {
              setAutoConfig(next)
              autoConfigRef.current = next
            }}
            onStartAuto={handleStartAuto}
            onStopAuto={() => stopAutoSpin('Stopped by player.')}
          />
        </section>

        {/* Dedicated Fixed-Height Recent-Spin Multiplier Ribbon (outside header — zero layout jump!) */}
        <div
          aria-label="Recent spin multipliers"
          className="mt-2 flex min-h-[30px] flex-nowrap items-center gap-2 rounded-xl border border-violet-400/25 bg-[var(--bg-panel)]/85 px-3 py-1"
        >
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            Recent Spins
          </span>
          <div className="no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto">
            {results.length === 0 ? (
              <span className="shrink-0 text-[10px] font-medium text-[var(--text-muted)]">
                Spin to record recent multipliers
              </span>
            ) : (
              results.slice(0, 8).map((item) => (
                <span
                  key={item.id}
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
                    item.won
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                      : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  {item.multiplier.toFixed(2)}×
                </span>
              ))
            )}
          </div>
        </div>

        {/* Full-Width Telemetry Strip */}
        <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Special</span>
            <span className="truncate text-xs font-extrabold text-violet-200">{chosenSpecialLabel ?? 'Book Expand'}</span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Multiplier</span>
            <span className="text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
              {lastResult ? formatMultiplier(lastResult.effectiveMultiplier) : `${globalMult}×`}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Last Page</span>
            <span className="text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
              {lastResult ? formatCredits(lastResult.totalPayout) : '0.00 GC'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Status</span>
            <span className="truncate text-xs font-extrabold capitalize text-[var(--text-primary)]">
              {freeSpinsLeft > 0
                ? `FS ${Math.max(1, freeSpinsTotal - freeSpinsLeft + 1)}/${Math.max(freeSpinsTotal, freeSpinsLeft)}`
                : spinning
                  ? `Spinning · ${speed}`
                  : `Ready · ${speed}`}
            </span>
          </div>
        </div>

        {/* Live Floor Feed directly below */}
        <div className="mt-5">
          <LiveBetsTable currentGame="tomeoflife" />
        </div>
      </main>

      <BonusHuntDrawer
        open={bonusHuntOpen}
        onClose={() => setBonusHuntOpen(false)}
        currentSlotId={TEMPLATE_ID}
        onJumpToSlot={handleJumpToSlot}
      />

      <FairnessModal
        open={fairnessOpen}
        onClose={() => setFairnessOpen(false)}
        game="tomeoflife"
      />

      {/* Multi-Tier Bonus Buy Modal */}
      {featureBuyOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Tome of Life bonus buy"
          onClick={() => setFeatureBuyOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-3xl border border-violet-300/45 bg-[var(--bg-panel)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[.2em] text-violet-300">
                  Bonus Buy · Virtual GC
                </p>
                <h3 className="mt-1 text-xl font-black text-[var(--text-primary)]">{template.title}</h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Base Stake: <strong className="text-[var(--text-primary)]">{formatCredits(stake)}</strong> · Balance:{' '}
                  <strong className="text-[var(--accent-gold)]">{formatCredits(balance)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFeatureBuyOpen(false)}
                aria-label="Close feature buy"
                className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid gap-3">
              {template.featureBuyTiers.map((tier) => {
                const tierCost = round2(stake * tier.costMultiplier)
                const affordable = balance >= tierCost && !spinning && freeSpinsLeft === 0
                const isSuper = tier.id === 'super'
                const isStandard = tier.id === 'standard'
                return (
                  <div
                    key={tier.id}
                    className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center ${
                      isSuper
                        ? 'border-amber-400/55 bg-gradient-to-r from-amber-500/12 via-violet-500/12 to-transparent'
                        : isStandard
                          ? 'border-violet-400/45 bg-violet-500/10'
                          : 'border-[var(--border)] bg-[var(--bg-canvas)]/70'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                            isSuper
                              ? 'bg-amber-400 text-slate-950'
                              : isStandard
                                ? 'bg-violet-400 text-slate-950'
                                : 'bg-slate-700 text-slate-100'
                          }`}
                        >
                          {tier.badge}
                        </span>
                        <h4 className="text-sm font-extrabold text-[var(--text-primary)]">{tier.label}</h4>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-secondary)]">{tier.subtitle}</p>
                    </div>
                    <button
                      type="button"
                      disabled={!affordable}
                      onClick={() => handleBuyTier(tier)}
                      className={`shrink-0 rounded-xl px-4 py-2.5 text-xs font-black tabular-nums transition disabled:cursor-not-allowed disabled:opacity-40 ${
                        isSuper
                          ? 'bg-gradient-to-r from-amber-400 to-orange-400 text-slate-950 hover:brightness-110'
                          : isStandard
                            ? 'bg-violet-400 text-slate-950 hover:bg-violet-300'
                            : 'border border-white/20 bg-white/10 text-white hover:bg-white/20'
                      }`}
                    >
                      {formatCredits(tierCost)}
                    </button>
                  </div>
                )
              })}
            </div>

            <p className="mt-4 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              Uses virtual GC credits only. No real money is wagered or paid out.
            </p>
          </div>
        </div>
      )}

      {/* Interactive Mechanic & Paytable Visual Guide Modal */}
      {paytableOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Tome of Life rules and paytable"
          onClick={() => setPaytableOpen(false)}
        >
          <div
            className="max-h-[86vh] w-full max-w-2xl overflow-auto rounded-3xl border border-violet-300/40 bg-[var(--bg-panel)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black tracking-[.22em] text-violet-300 uppercase">
                  Arcane Chapter Ledger &amp; Paytable
                </p>
                <h3 className="mt-1 text-xl font-black text-[var(--text-primary)]">{template.title}</h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {template.mechanicBadge} ·{' '}
                  <span className="font-bold tabular-nums" style={{ color: oddsCfg.accentHex }}>
                    {liveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
                  </span>{' '}
                  · {template.volatility} Volatility · Max {template.maxWin}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaytableOpen(false)}
                aria-label="Close paytable"
                className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-2xl border border-violet-400/35 bg-[var(--bg-canvas)]/75 p-3.5">
              <div className="flex items-center gap-2 text-xs font-extrabold text-violet-200">
                <Layers className="h-4 w-4" />
                Arcane Book Special Expanding Symbol
              </div>
              <p className="mt-1.5 text-xs leading-5 text-[var(--text-secondary)]">{template.mechanicDescription}</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-2.5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-violet-300">Sacred Selection</p>
                  <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">
                    3+ Tome Scatters consecrate 1 Special Symbol before Free Spins start.
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-2.5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-violet-300">Full-Reel Sweep</p>
                  <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">
                    Landing 2+ premium or 3+ rank special symbols expands every matching reel.
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-2.5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-violet-300">Non-Adjacent Pay</p>
                  <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">
                    Expanded reels pay scatter-style across all 5 lines simultaneously.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-[.18em] text-[var(--text-muted)]">
                Symbol Payout Ladder (Multiplier of Stake)
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {template.symbols.map((symbol) => (
                  <div
                    key={symbol.id}
                    className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 px-3 py-2"
                  >
                    <img
                      src={`${symbol.asset}?v=2110`}
                      alt={symbol.label}
                      className="h-10 w-10 shrink-0 rounded-lg bg-black/40 object-contain p-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="truncate text-sm font-bold"
                          style={{ color: `#${symbol.color.toString(16).padStart(6, '0')}` }}
                        >
                          {symbol.label}
                        </span>
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-[var(--text-secondary)]">
                          {symbol.kind}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                        3× {symbol.payouts[3] ?? 0} · 4× {symbol.payouts[4] ?? 0} · 5× {symbol.payouts[5] ?? 0}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-violet-400/25 bg-violet-500/10 p-3 text-xs leading-5 text-[var(--text-secondary)]">
              <BookOpen className="mr-1.5 inline h-3.5 w-3.5 text-violet-300" />
              {template.rtpDisclosure} Virtual GC credits only.
            </div>
          </div>
        </div>
      )}

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.payout ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="tomeoflife"
        gameTitle={template.title}
        roundKey={bigWin?.id}
        mascotUrl={`/assets/games/slots/mascots/${template.id}.webp?v=2110`}
        onClose={() => setBigWin(null)}
      />
    </div>
  )
}
