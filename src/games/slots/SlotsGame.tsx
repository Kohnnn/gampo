import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Award,
  BookmarkCheck,
  BookOpen,
  ChevronRight,
  Coins,
  Flame,
  Gift,
  Layers,
  Play,
  RotateCw,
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
} from '../../core/bonusHuntStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { nextInt } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, GameSlug } from '../../core/types'
import {
  PixiSlotCabinet,
  STANDALONE_SLOT_IDS,
  slotTemplates,
  type PixiSlotCabinetHandle,
  type SlotEvaluation,
  type SlotSpinSpeed,
  type SlotTemplateId,
  type StandaloneSlotId,
} from '../../engines/slot'
import {
  chooseBookSpecialSymbol,
  rollHoldAndWinRespin,
  type HoldAndWinState,
  type RoamingWild,
} from '../../engines/slot/slotMath'
import type { FeatureBuyTier, SlotSignatureMechanic } from '../../engines/slot/slotTemplates'

export interface SlotsGameProps {
  initialTemplateId?: SlotTemplateId
  standalone?: boolean
}

const studioTemplateIds: readonly StandaloneSlotId[] = STANDALONE_SLOT_IDS

type BonusBanner = {
  kind: 'intro' | 'recap'
  badge: string
  title: string
  subtitle: string
  detail?: string
  nextHuntEntry?: QueuedBonusEntry | null
}

type PendingSpin = {
  stake: number
  roundDebit: number
  roundPayout: number
  freeRemaining: number
  freeTotal: number
  freeSpinsPlayed: number
  peakMultiplier: number
  featureTier?: FeatureBuyTier['id']
  featureTrigger: boolean
  bonusTriggeredInRound: boolean
  globalMultiplier: number
  stickyWildReels: number[]
  bookSpecialSymbolId?: string
  spots: Record<string, number>
  globalOrbMult: number
  trailStep: number
  roamingWilds: RoamingWild[]
  huntBonusId?: string
}

type PreBonusOffer = {
  pending: PendingSpin
  freeSpins: number
  startMultiplier: number
  chosenBookLabel?: string
  triggerCostGc: number
}

type HoldSession = {
  state: HoldAndWinState
  initialCreditedValue: number
  respinIndex: number
  pending: PendingSpin
}

type ChestReward = {
  label: string
  extraSpins: number
  extraMult: number
  major: boolean
}

function rollPreBonusChest(slotId: string, chestIndex: number, sequence: number): ChestReward {
  const pick = nextInt(`slot:prebonus-chest:${slotId}:${chestIndex}:${sequence}`, 4)
  if (pick === 0) return { label: '+2 Free Spins', extraSpins: 2, extraMult: 0, major: false }
  if (pick === 1) return { label: '+4 Free Spins', extraSpins: 4, extraMult: 0, major: true }
  if (pick === 2) return { label: '+1× Start Multiplier', extraSpins: 0, extraMult: 1, major: false }
  return { label: '+2× Start Multiplier', extraSpins: 0, extraMult: 2, major: true }
}

function slotRouteForId(slotId: string): string {
  if (slotId === 'tome-of-life' || slotId === 'tomeoflife') return '/tome-of-life'
  return `/${slotId}`
}

function makeResult(
  result: SlotEvaluation,
  stake: number,
  gameSlug: GameSlug,
  templateId: SlotTemplateId,
  freeSpin: boolean,
): BetResult {
  const payout = round2(result.totalPayout)
  return {
    id: `slots-${Date.now().toString(36)}`,
    game: gameSlug,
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
      templateId,
      scatterCount: result.scatterCount,
      freeSpinsAwarded: result.freeSpinsAwarded,
      freeSpin,
      bonusTriggered: result.bonusTriggered,
      waysToWin: result.waysToWin,
      cascades: result.cascades.length,
      collectorTotal: result.collectorTotal,
      duelMultipliers: result.duelMultipliers,
      signatureMechanic: result.signatureMechanic,
    },
  }
}

function mechanicHighlights(sig: SlotSignatureMechanic): Array<{ label: string; detail: string }> {
  switch (sig) {
    case 'hold-and-win':
      return [
        { label: '3-Respin Lock', detail: 'Every new vault coin resets respins to 3.' },
        { label: 'Vault Modifiers', detail: 'Collector, Doubler ×2, Payer, and Mini–Grand coins.' },
        { label: 'Full-Board Grand', detail: 'Fill all 15 vaults to unlock the 5,000× GRAND.' },
      ]
    case 'collector-trail':
      return [
        { label: '12-Step Trail', detail: '4 Fisherman → 2× · 8 → 3× · 12 → 10× + Retriggers.' },
        { label: 'Credit Collect', detail: 'Fisherman Wild reels in all visible catch values.' },
        { label: 'Rescue Modifiers', detail: 'Dynamite & Hook rescues turn near-misses into catches.' },
      ]
    case 'duel-vs':
      return [
        { label: 'VS Shootout', detail: 'Wild reels expand full-height into Outlaw vs Marshal duels.' },
        { label: 'Up to 100×', detail: 'The winning fighter locks their multiplier onto the reel.' },
        { label: 'Sticky Bonus', detail: 'Expanded wild reels lock across Free Spins rounds.' },
      ]
    case 'orb-accumulator':
      return [
        { label: 'Pay-Anywhere', detail: '8+ matching symbols anywhere trigger cascading tumbles.' },
        { label: 'Winged Orbs', detail: '2× to 500× orbs fly into the Global Multiplier.' },
        { label: 'Persistent Total', detail: 'Global orb multiplier accumulates through Free Spins.' },
      ]
    case 'multiplier-spots':
      return [
        { label: 'Heat Spots', detail: 'Winning cells mark spots at 2× and double on repeat hits.' },
        { label: 'Up to 128×', detail: '2× → 4× → 8× → 16× → 32× → 64× → 128× per cell.' },
        { label: 'Sticky Bonus', detail: 'All marked spots persist for the entire Free Spins round.' },
      ]
    case 'katana-xsplit':
      return [
        { label: 'Katana xSplit', detail: 'Blade wilds slash horizontally or diagonally across cells.' },
        { label: '2× & 4× Splits', detail: 'Sliced symbols multiply payline returns by 2× or 4×.' },
        { label: 'Expanding Wilds', detail: 'Wild columns expand full-height with bonus multipliers.' },
      ]
    case 'xnudge-express':
      return [
        { label: 'Step-Up Nudges', detail: 'Express wilds nudge to fill the reel, adding +1× per step.' },
        { label: 'Stacked Multiplier', detail: 'Multiple xNudge columns combine on winning paylines.' },
        { label: 'Persistent Rails', detail: 'Super tier adds +2× bonus to every xNudge column.' },
      ]
    case 'roaming-lanterns':
      return [
        { label: 'Drifting Wilds', detail: 'Spirit Lantern wilds glide to neighboring cells every spin.' },
        { label: 'Path Fusion', detail: 'Crossing lanterns fuse together and surge their multiplier.' },
        { label: 'Step-Up Bonus', detail: 'Lanterns step up +1× during Free Spins.' },
      ]
    case 'thunder-sync':
      return [
        { label: 'Synced Reels', detail: '2 or 3 adjacent columns lock with identical cloned symbols.' },
        { label: 'Thunder Boost', detail: 'Twin synced wins gain 2× · Triple synced wins gain 3×.' },
        { label: 'Guaranteed Sync', detail: 'Every Free Spin fires synchronized lightning columns.' },
      ]
    case 'charge-meter':
      return [
        { label: '4-Stage Meter', detail: '5 → Wilds · 10 → Upgrade · 15 → Mega 3×3 · 20 → 5× OD.' },
        { label: 'Cascade Charge', detail: 'Every cleared tumble symbol charges the overhead meter.' },
        { label: 'Overdrive 5×', detail: 'Maxing the meter unleashes a 5× overdrive surge.' },
      ]
    case 'book-expand':
      return [
        { label: 'Sacred Selection', detail: '3+ Book scatters pick a random Special Expanding Symbol.' },
        { label: 'Full-Reel Sweep', detail: 'Special symbols expand vertically across entire columns.' },
        { label: 'Non-Adjacent Pay', detail: 'Expanded reels pay scatter-style across all 5 lines.' },
      ]
    case 'megaways-tracker':
      return [
        { label: 'Variable Reels', detail: '6 columns roll 2–6 rows + 4-cell horizontal Top Tracker.' },
        { label: 'Up to 117,649 Ways', detail: 'Top Tracker extends ways on columns 2–5 with cascades.' },
        { label: 'Mystery Shimmer', detail: 'Mystery doors reveal matching Manor premiums simultaneously.' },
      ]
    case 'vegas-wheel':
      return [
        { label: 'Neon Wheel', detail: 'Bonus triggers spin the overhead 2×–25× neon wheel.' },
        { label: 'VIP Chrome', detail: 'Super tier upgrades wheel floor to 5×–25× multipliers.' },
        { label: 'Classic Lines', detail: 'Crisp 5-reel classic paylines with steady hit rhythm.' },
      ]
    case 'sandstorm-chain':
      return [
        { label: 'Sandstorm Rescue', detail: 'Dead spins can unleash a Sandstorm forming 6+ matching relics.' },
        { label: 'Tumble Ladder', detail: 'Cascades climb 1× → 2× → 3× → 5× → 8× → 12× multipliers.' },
        { label: 'Pharaoh Super', detail: 'Super tier prioritizes premium hero sandstorm chains.' },
      ]
  }
}

export function SlotsGame({ initialTemplateId, standalone = false }: SlotsGameProps) {
  const navigate = useNavigate()
  const cinemaRef = useRef<HTMLDivElement>(null)
  const cabinetRef = useRef<PixiSlotCabinetHandle>(null)
  const pendingRef = useRef<PendingSpin | null>(null)
  const holdSessionRef = useRef<HoldSession | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sequenceRef = useRef(0)

  const resolvedInitial: SlotTemplateId =
    initialTemplateId && slotTemplates[initialTemplateId] ? initialTemplateId : 'vault-rush'

  const turboMode = useWalletStore((state) => state.turboMode)
  const setTurboMode = useWalletStore((state) => state.setTurboMode)
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const pushToast = useWalletStore((state) => state.pushToast)
  const togglePinnedGame = useWalletStore((state) => state.togglePinnedGame)

  const collectMode = useBonusHuntStore((s) => s.collectMode)
  const openingBonus = useBonusHuntStore((s) =>
    s.openingIndex !== null ? s.queuedBonuses[s.openingIndex] ?? null : null,
  )

  const [templateId, setTemplateId] = useState<SlotTemplateId>(resolvedInitial)
  const [instantMode, setInstantMode] = useState(false)
  const [ante, setAnte] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stake, setStake] = useState(10)
  const [lastWin, setLastWin] = useState(0)
  const [winPulseKey, setWinPulseKey] = useState(0)
  const [freeSpins, setFreeSpins] = useState(0)
  const [freeSpinsTotal, setFreeSpinsTotal] = useState(0)
  const [globalMult, setGlobalMult] = useState(1)
  const [results, setResults] = useState<BetResult[]>([])
  const [paytableOpen, setPaytableOpen] = useState(false)
  const [featureBuyOpen, setFeatureBuyOpen] = useState(false)
  const [bonusHuntOpen, setBonusHuntOpen] = useState(false)
  const [fairnessOpen, setFairnessOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [bonusBanner, setBonusBanner] = useState<BonusBanner | null>(null)
  const [preBonusOffer, setPreBonusOffer] = useState<PreBonusOffer | null>(null)
  const [lastEvaluation, setLastEvaluation] = useState<SlotEvaluation | null>(null)

  // Smart Auto-Spin state
  const [autoConfig, setAutoConfig] = useState<AutoSpinConfig>(DEFAULT_AUTO_SPIN_CONFIG)
  const [autoActive, setAutoActive] = useState(false)
  const [autoRemaining, setAutoRemaining] = useState<number | null>(null)
  const autoActiveRef = useRef(false)
  const autoConfigRef = useRef<AutoSpinConfig>(DEFAULT_AUTO_SPIN_CONFIG)
  const autoRemainingRef = useRef<number | null>(null)
  const autoNetRef = useRef(0)

  // Live signature mechanic states passed down to PixiSlotCabinet
  const [holdAndWinLive, setHoldAndWinLive] = useState<HoldAndWinState | null>(null)
  const [bookSpecialSymbolId, setBookSpecialSymbolId] = useState<string | null>(null)
  const [activeSpots, setActiveSpots] = useState<Record<string, number> | null>(null)
  const [collectorTrailStep, setCollectorTrailStep] = useState(0)
  const [globalOrbMult, setGlobalOrbMult] = useState(0)
  const [roamingWilds, setRoamingWilds] = useState<RoamingWild[] | null>(null)

  const speed: SlotSpinSpeed = instantMode ? 'instant' : turboMode ? 'turbo' : 'normal'
  const speedRef = useRef<SlotSpinSpeed>(speed)
  useEffect(() => {
    speedRef.current = speed
  }, [speed])

  const template = slotTemplates[templateId]
  const workspaceGame = (standalone ? templateId : 'slots') as GameSlug
  const pinned = useWalletStore((s) => s.pinnedGames.includes(workspaceGame))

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
        id: `auto-stop-${Date.now()}`,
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
    if (busy || freeSpins > 0 || preBonusOffer) return
    setPaytableOpen(false)
    setFeatureBuyOpen(true)
    playSound('click')
  }, [busy, freeSpins, preBonusOffer])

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

  const resetTemplateSession = useCallback(() => {
    stopAutoSpin()
    if (timerRef.current) clearTimeout(timerRef.current)
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    holdSessionRef.current = null
    pendingRef.current = null
    setBusy(false)
    setPreBonusOffer(null)
    setHoldAndWinLive(null)
    setBookSpecialSymbolId(null)
    setActiveSpots(null)
    setCollectorTrailStep(0)
    setGlobalOrbMult(0)
    setRoamingWilds(null)
    setLastEvaluation(null)
    setLastWin(0)
    setBigWin(null)
    clearBanner()
    setFreeSpins(0)
    setFreeSpinsTotal(0)
    setGlobalMult(1)
  }, [clearBanner, stopAutoSpin])

  useEffect(() => {
    if (initialTemplateId && slotTemplates[initialTemplateId]) {
      setTemplateId(initialTemplateId)
      resetTemplateSession()
    }
  }, [initialTemplateId, resetTemplateSession])

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    if (autoTimerRef.current) clearTimeout(autoTimerRef.current)
    pendingRef.current = null
    holdSessionRef.current = null
    autoActiveRef.current = false
    bgmEngine.stopBgm()
  }, [])

  // Dynamic per-slot Idle -> Bonus BGM crossfade
  useEffect(() => {
    const inBonus = freeSpins > 0 || Boolean(holdAndWinLive?.triggered)
    bgmEngine.setSlotTheme(template.id, inBonus ? 'bonus' : 'idle')
  }, [freeSpins, holdAndWinLive?.triggered, template.id])

  const addResult = useCallback((result: SlotEvaluation, betStake: number, freeSpin: boolean) => {
    const entry = makeResult(result, betStake, workspaceGame, templateId, freeSpin)
    entry.id = `slots-${Date.now().toString(36)}-${sequenceRef.current++}`
    setResults((current) => [entry, ...current].slice(0, 8))
    setLastEvaluation(result)
    const payout = round2(result.totalPayout)
    if (payout > 0) {
      setLastWin(payout)
      setWinPulseKey((k) => k + 1)
    } else if (!freeSpin) {
      setLastWin(0)
    }
    if (payout >= betStake * 10 && betStake > 0) {
      setBigWin({ amount: payout, multiplier: payout / betStake })
      playSound('bigwin')
    }
  }, [templateId, workspaceGame])

  const queue = useCallback((action: () => void) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    const activeSpeed = speedRef.current
    timerRef.current = setTimeout(action, activeSpeed === 'instant' ? 60 : activeSpeed === 'turbo' ? 120 : 240)
  }, [])

  const startFreeSpin = useCallback(() => {
    const pending = pendingRef.current
    if (!pending || pending.freeRemaining <= 0) return
    setBigWin(null)
    cabinetRef.current?.spin(speedRef.current, {
      freeSpin: true,
      featureTier: pending.featureTier,
      persistentMultiplier: pending.globalMultiplier,
      stickyWildReels: pending.stickyWildReels,
      bookSpecialSymbolId: pending.bookSpecialSymbolId,
      previousSpots: Object.keys(pending.spots).length > 0 ? pending.spots : undefined,
      previousGlobalOrbMult: pending.globalOrbMult > 0 ? pending.globalOrbMult : undefined,
      previousTrailStep: pending.trailStep > 0 ? pending.trailStep : undefined,
      previousRoamingWilds: pending.roamingWilds.length > 0 ? pending.roamingWilds : undefined,
    })
  }, [])

  const startPaidSpinRef = useRef<(betStake: number, options?: { tier?: FeatureBuyTier }) => boolean>(() => false)

  const evaluateAutoContinuation = useCallback((roundStake: number, roundDebit: number, roundPayout: number, bonusTriggered: boolean) => {
    if (!autoActiveRef.current) return
    const cfg = autoConfigRef.current
    autoNetRef.current = round2(autoNetRef.current + (roundPayout - roundDebit))

    if (bonusTriggered && cfg.stopOnBonus) {
      stopAutoSpin('Bonus feature triggered.')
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
      if (!ok) stopAutoSpin('Insufficient practice balance.')
    }, delay)
  }, [stake, stopAutoSpin])

  const finishOrContinue = useCallback((pending: PendingSpin) => {
    if (pending.freeRemaining > 0) {
      setFreeSpins(pending.freeRemaining)
      setGlobalMult(pending.globalMultiplier)
      queue(startFreeSpin)
      return
    }

    // Record settled spin telemetry in bonusHuntStore
    bonusHuntStore.getState().recordSessionSpin({
      slotId: template.id,
      slotTitle: template.title,
      stakeGc: pending.roundDebit,
      winGc: pending.roundPayout,
    })

    let nextHuntEntry: QueuedBonusEntry | null = null
    if (pending.huntBonusId) {
      bonusHuntStore.getState().recordOpenedBonus(pending.huntBonusId, pending.roundPayout)
      nextHuntEntry = bonusHuntStore.getState().advanceOpening()
    }

    if (pending.freeSpinsPlayed > 0) {
      setLastWin(round2(pending.roundPayout))
      setWinPulseKey((k) => k + 1)
      showBanner(
        {
          kind: 'recap',
          badge: pending.huntBonusId ? 'BONUS HUNT OPENED' : 'BONUS COMPLETE',
          title: `${formatCredits(pending.roundPayout)} Won`,
          subtitle: `${pending.freeSpinsPlayed} Free Spins · Peak ${formatMultiplier(pending.peakMultiplier)}`,
          detail: nextHuntEntry
            ? `Next queued bonus: ${nextHuntEntry.slotTitle}`
            : 'All virtual GC practice-credit returns credited.',
          nextHuntEntry,
        },
        4800,
      )
      if (pending.roundPayout >= pending.stake * 10) {
        playSound('slotCoinShower')
      }
    }

    setFreeSpins(0)
    setFreeSpinsTotal(0)
    setGlobalMult(1)
    setBookSpecialSymbolId(null)
    setActiveSpots(null)
    setCollectorTrailStep(0)
    setGlobalOrbMult(0)
    setRoamingWilds(null)
    pendingRef.current = null
    setBusy(false)

    evaluateAutoContinuation(
      pending.stake,
      pending.roundDebit,
      pending.roundPayout,
      pending.bonusTriggeredInRound,
    )
  }, [evaluateAutoContinuation, queue, showBanner, startFreeSpin, template.id, template.title])

  // Launch Free Spins from a Pre-Bonus Offer (optionally boosted by Mystery Chest)
  const launchPreBonusOffer = useCallback((
    offer: PreBonusOffer,
    chestBoost?: ChestReward,
  ) => {
    const totalSpins = offer.freeSpins + (chestBoost?.extraSpins ?? 0)
    const startMult = offer.startMultiplier + (chestBoost?.extraMult ?? 0)
    const nextPending: PendingSpin = {
      ...offer.pending,
      freeRemaining: totalSpins,
      freeTotal: totalSpins,
      globalMultiplier: startMult,
      peakMultiplier: Math.max(offer.pending.peakMultiplier, startMult),
    }
    setPreBonusOffer(null)
    pendingRef.current = nextPending
    setFreeSpins(totalSpins)
    setFreeSpinsTotal(totalSpins)
    setGlobalMult(startMult)

    playSound(chestBoost?.major ? 'bigwin' : 'slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: chestBoost ? 'MYSTERY CHEST REVEAL!' : 'FREE SPINS ACTIVE',
        title: chestBoost ? `${chestBoost.label} · ${totalSpins} Free Spins` : `${totalSpins} Free Spins Started`,
        subtitle: offer.chosenBookLabel
          ? `Special Expanding Symbol: ${offer.chosenBookLabel} · ${startMult}× Mult`
          : `${template.mechanicBadge} · ${startMult}× Start Multiplier`,
      },
      3000,
    )
    queue(startFreeSpin)
  }, [queue, showBanner, startFreeSpin, template.mechanicBadge])

  // Bank a triggered bonus into the Multi-Slot Bonus Hunt queue
  const bankOfferToBonusHunt = useCallback((offer: PreBonusOffer) => {
    bonusHuntStore.getState().addQueuedBonus({
      slotId: template.id,
      slotTitle: template.title,
      stakeGc: offer.pending.stake,
      freeSpins: offer.freeSpins,
      globalMultiplier: offer.startMultiplier,
      triggerCostGc: offer.triggerCostGc,
    })
    bonusHuntStore.getState().recordSessionSpin({
      slotId: template.id,
      slotTitle: template.title,
      stakeGc: offer.pending.roundDebit,
      winGc: offer.pending.roundPayout,
    })
    playSound('chip')
    pushToast({
      id: `hunt-save-${Date.now()}`,
      title: 'Saved to Bonus Hunt',
      message: `${template.title} (${offer.freeSpins} FS @ ${formatCredits(offer.pending.stake)}) banked in your hunt queue.`,
      tone: 'success',
      createdAt: Date.now(),
    })
    setPreBonusOffer(null)
    setFreeSpins(0)
    setFreeSpinsTotal(0)
    setBookSpecialSymbolId(null)
    setGlobalMult(1)
    pendingRef.current = null
    setBusy(false)

    evaluateAutoContinuation(
      offer.pending.stake,
      offer.pending.roundDebit,
      offer.pending.roundPayout,
      true,
    )
  }, [evaluateAutoContinuation, pushToast, template.id, template.title])

  // Auto-launch a queued Bonus Hunt bonus when navigated/selected for opening
  useEffect(() => {
    if (!openingBonus || openingBonus.status !== 'opening') return
    if (openingBonus.slotId !== template.id) return
    if (busy || freeSpins > 0 || preBonusOffer || pendingRef.current || holdSessionRef.current) return
    if (!cabinetRef.current) return

    stopAutoSpin()
    setBigWin(null)
    clearBanner()

    let chosenBookId: string | undefined
    let chosenBookLabel = ''
    if (template.signatureMechanic === 'book-expand') {
      chosenBookId = chooseBookSpecialSymbol(template.id, `hunt-book-${openingBonus.id}`)
      chosenBookLabel = template.symbols.find((s) => s.id === chosenBookId)?.label ?? 'RELIC'
      setBookSpecialSymbolId(chosenBookId)
      playSound('slotBookFlip')
    }

    const startMult = Math.max(1, openingBonus.globalMultiplier)
    const huntPending: PendingSpin = {
      stake: openingBonus.stakeGc,
      roundDebit: 0,
      roundPayout: 0,
      freeRemaining: openingBonus.freeSpins,
      freeTotal: openingBonus.freeSpins,
      freeSpinsPlayed: 0,
      peakMultiplier: startMult,
      featureTrigger: false,
      bonusTriggeredInRound: true,
      globalMultiplier: startMult,
      stickyWildReels: [],
      bookSpecialSymbolId: chosenBookId,
      spots: {},
      globalOrbMult: 0,
      trailStep: 0,
      roamingWilds: [],
      huntBonusId: openingBonus.id,
    }

    setStake(openingBonus.stakeGc)
    pendingRef.current = huntPending
    setFreeSpins(openingBonus.freeSpins)
    setFreeSpinsTotal(openingBonus.freeSpins)
    setGlobalMult(startMult)
    setBusy(true)
    playSound('slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: 'BONUS HUNT OPENING',
        title: `${template.title} · ${openingBonus.freeSpins} Free Spins`,
        subtitle: chosenBookLabel
          ? `Special: ${chosenBookLabel} · Stake ${formatCredits(openingBonus.stakeGc)}`
          : `Stake ${formatCredits(openingBonus.stakeGc)} · ${startMult}× Start Multiplier`,
      },
      3000,
    )
    queue(startFreeSpin)
  }, [
    busy,
    clearBanner,
    freeSpins,
    openingBonus,
    preBonusOffer,
    queue,
    showBanner,
    startFreeSpin,
    stopAutoSpin,
    template.id,
    template.signatureMechanic,
    template.symbols,
    template.title,
  ])

  // Interactive Hold & Win 3-Respin Loop step executor (Vault Rush)
  const stepHoldAndWinRespin = useCallback(() => {
    const session = holdSessionRef.current
    if (!session) return
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }

    const nextIndex = session.respinIndex + 1
    const res = rollHoldAndWinRespin(
      templateId,
      session.pending.stake,
      session.state.lockedCoins,
      session.state.respinsLeft,
      `hw-${sequenceRef.current}-${nextIndex}`,
    )

    const nextState: HoldAndWinState = {
      triggered: !res.finished,
      respinsLeft: res.respinsLeft,
      lockedCoins: res.lockedCoins,
      totalValue: res.totalValue,
    }
    session.state = nextState
    session.respinIndex = nextIndex
    setHoldAndWinLive({ ...nextState, triggered: true })

    if (res.newCoins.length > 0) {
      playSound('slotHoldFill', { step: Math.min(10, res.lockedCoins.length) })
    } else {
      playSound('slotStop')
    }
    if (res.jackpotDrop) {
      playSound('slotJackpot')
    }

    if (res.finished) {
      const bonusExtra = round2(Math.max(0, res.totalValue - session.initialCreditedValue))
      if (bonusExtra > 0) {
        creditReturn(bonusExtra, workspaceGame, {
          templateId,
          holdAndWinFinal: true,
          lockedCoins: res.lockedCoins.length,
          jackpotTier: res.jackpotDrop?.tier,
        })
      }
      const updatedTotal = round2(session.pending.roundPayout + bonusExtra)
      const finishedPending: PendingSpin = {
        ...session.pending,
        roundPayout: updatedTotal,
      }
      holdSessionRef.current = null
      setLastWin(round2(res.totalValue))
      setWinPulseKey((k) => k + 1)

      if (res.totalValue >= finishedPending.stake * 10) {
        playSound(res.jackpotDrop ? 'slotJackpot' : 'slotCoinShower')
        setBigWin({
          amount: round2(res.totalValue),
          multiplier: res.totalValue / Math.max(1, finishedPending.stake),
        })
      }

      showBanner(
        {
          kind: 'recap',
          badge: res.jackpotDrop ? `${res.jackpotDrop.tier.toUpperCase()} VAULT!` : 'HOLD & WIN RECAP',
          title: `${formatCredits(res.totalValue)} Vault Total`,
          subtitle: `${res.lockedCoins.length} Vault Coins Locked in ${nextIndex} Respins`,
          detail: bonusExtra > 0 ? `+${formatCredits(bonusExtra)} added from respins` : 'Vault collection complete',
        },
        4500,
      )

      holdTimerRef.current = setTimeout(() => {
        setHoldAndWinLive(null)
        finishOrContinue(finishedPending)
      }, speedRef.current === 'instant' ? 120 : speedRef.current === 'turbo' ? 380 : 720)
      return
    }

    const delay = speedRef.current === 'instant' ? 110 : speedRef.current === 'turbo' ? 360 : 780
    holdTimerRef.current = setTimeout(stepHoldAndWinRespin, delay)
  }, [creditReturn, finishOrContinue, showBanner, templateId, workspaceGame])

  const handleSpinComplete = useCallback((evaluation: SlotEvaluation) => {
    const pending = pendingRef.current
    if (!pending) return
    const freeSpin = pending.freeRemaining > 0
    const payout = round2(evaluation.totalPayout)
    const updatedPayout = round2(pending.roundPayout + payout)

    creditReturn(payout, workspaceGame, {
      templateId,
      multiplier: evaluation.effectiveMultiplier,
      freeSpin,
      featureTrigger: pending.featureTrigger,
      scatterCount: evaluation.scatterCount,
    })
    addResult(evaluation, freeSpin ? 0 : pending.stake, freeSpin)

    // Update live signature mechanic HUD states
    if (evaluation.multiplierSpots) setActiveSpots(evaluation.multiplierSpots)
    if (evaluation.collectorTrail) setCollectorTrailStep(evaluation.collectorTrail.trailStep)
    if (evaluation.globalOrbMultiplier !== undefined) setGlobalOrbMult(evaluation.globalOrbMultiplier)
    if (evaluation.roamingWilds) setRoamingWilds(evaluation.roamingWilds)

    const nextSpots = evaluation.multiplierSpots ?? pending.spots
    const nextOrbMult = evaluation.globalOrbMultiplier ?? pending.globalOrbMult
    const nextTrail = evaluation.collectorTrail?.trailStep ?? pending.trailStep
    const nextRoaming = evaluation.roamingWilds ?? pending.roamingWilds
    const nextPeak = Math.max(pending.peakMultiplier, evaluation.effectiveMultiplier)

    const newlyAwarded =
      evaluation.freeSpinsAwarded +
      (pending.featureTrigger && !freeSpin && evaluation.freeSpinsAwarded === 0 ? template.freeSpinCount : 0)

    // Interactive Hold & Win 3-Respin Loop for Vault Rush
    if (!freeSpin && template.signatureMechanic === 'hold-and-win' && evaluation.holdAndWin?.triggered) {
      if (autoActiveRef.current && autoConfigRef.current.stopOnBonus) {
        stopAutoSpin('Hold & Win Vault Bonus triggered!')
      }
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        peakMultiplier: nextPeak,
        freeRemaining: newlyAwarded,
        freeTotal: newlyAwarded,
        featureTrigger: false,
        bonusTriggeredInRound: true,
        spots: nextSpots,
        globalOrbMult: nextOrbMult,
        trailStep: nextTrail,
        roamingWilds: nextRoaming,
      }
      pendingRef.current = nextPending
      holdSessionRef.current = {
        state: { ...evaluation.holdAndWin },
        initialCreditedValue: evaluation.holdAndWin.totalValue,
        respinIndex: 0,
        pending: nextPending,
      }
      setHoldAndWinLive({ ...evaluation.holdAndWin })
      playSound('slotBonusIntro')
      showBanner(
        {
          kind: 'intro',
          badge: 'HOLD & WIN TRIGGERED',
          title: `${evaluation.holdAndWin.lockedCoins.length} Vault Coins Locked!`,
          subtitle: '3 Respins · Any new coin resets respins back to 3',
          detail: 'Click Respin Vault or watch auto-respin cadence.',
        },
        3200,
      )
      const firstDelay = speedRef.current === 'instant' ? 120 : speedRef.current === 'turbo' ? 420 : 880
      holdTimerRef.current = setTimeout(stepHoldAndWinRespin, firstDelay)
      return
    }

    if (freeSpin) {
      const nextMult = pending.globalMultiplier + (evaluation.totalPayout > 0 ? 1 : 0)
      const nextSticky = Array.from(new Set([...pending.stickyWildReels, ...evaluation.expandedWildReels])).slice(0, 3)
      const remaining = pending.freeRemaining - 1 + evaluation.freeSpinsAwarded
      const nextTotal = pending.freeTotal + evaluation.freeSpinsAwarded
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        freeRemaining: remaining,
        freeTotal: nextTotal,
        freeSpinsPlayed: pending.freeSpinsPlayed + 1,
        peakMultiplier: nextPeak,
        globalMultiplier: nextMult,
        stickyWildReels: nextSticky,
        spots: nextSpots,
        globalOrbMult: nextOrbMult,
        trailStep: nextTrail,
        roamingWilds: nextRoaming,
      }
      pendingRef.current = nextPending
      setFreeSpins(remaining)
      setFreeSpinsTotal(nextTotal)
      setGlobalMult(nextMult)
      if (evaluation.freeSpinsAwarded > 0) {
        playSound('slotBonusIntro')
        showBanner(
          {
            kind: 'intro',
            badge: 'RETRIGGER!',
            title: `+${evaluation.freeSpinsAwarded} Extra Free Spins`,
            subtitle: `${remaining} Free Spins remaining · ${nextMult}× multiplier`,
          },
          2400,
        )
      }
      if (remaining > 0) queue(startFreeSpin)
      else finishOrContinue({ ...nextPending, freeRemaining: 0 })
      return
    }

    if (newlyAwarded > 0) {
      let chosenBookId = pending.bookSpecialSymbolId
      let chosenBookLabel = ''
      if (template.signatureMechanic === 'book-expand') {
        chosenBookId = chooseBookSpecialSymbol(template.id, `fs-book-${sequenceRef.current}`)
        chosenBookLabel = template.symbols.find((s) => s.id === chosenBookId)?.label ?? 'RELIC'
        setBookSpecialSymbolId(chosenBookId)
        playSound('slotBookFlip')
      }
      playSound('slotBonusIntro')

      const startMult = Math.max(2, pending.globalMultiplier)
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        freeRemaining: newlyAwarded,
        freeTotal: newlyAwarded,
        freeSpinsPlayed: 0,
        peakMultiplier: Math.max(nextPeak, startMult),
        featureTrigger: false,
        bonusTriggeredInRound: true,
        globalMultiplier: startMult,
        stickyWildReels: evaluation.expandedWildReels.slice(0, 2),
        bookSpecialSymbolId: chosenBookId,
        spots: nextSpots,
        globalOrbMult: nextOrbMult,
        trailStep: nextTrail,
        roamingWilds: nextRoaming,
      }

      const offer: PreBonusOffer = {
        pending: nextPending,
        freeSpins: newlyAwarded,
        startMultiplier: startMult,
        chosenBookLabel: chosenBookLabel || undefined,
        triggerCostGc: pending.roundDebit,
      }

      const isCollectMode = bonusHuntStore.getState().collectMode
      if (autoActiveRef.current) {
        if (autoConfigRef.current.stopOnBonus) {
          stopAutoSpin('Free Spins bonus triggered!')
          pendingRef.current = nextPending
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

      // Present non-blocking Pre-Bonus card (1-click Start, Pick 1 of 3 Chests, or Save to Bonus Hunt)
      pendingRef.current = nextPending
      setPreBonusOffer(offer)
      return
    }

    finishOrContinue({ ...pending, roundPayout: updatedPayout, peakMultiplier: nextPeak })
  }, [
    addResult,
    bankOfferToBonusHunt,
    creditReturn,
    finishOrContinue,
    launchPreBonusOffer,
    queue,
    showBanner,
    startFreeSpin,
    stepHoldAndWinRespin,
    stopAutoSpin,
    template.freeSpinCount,
    template.id,
    template.signatureMechanic,
    template.symbols,
    templateId,
    workspaceGame,
  ])

  const startPaidSpin = useCallback((
    betStake: number,
    options?: {
      tier?: FeatureBuyTier
    },
  ): boolean => {
    setBigWin(null)
    clearBanner()
    setFeatureBuyOpen(false)
    setPaytableOpen(false)

    if (busy || pendingRef.current || holdSessionRef.current || preBonusOffer || !cabinetRef.current) {
      return false
    }

    const tier = options?.tier
    const boostTier = template.featureBuyTiers.find((t) => t.id === 'boost')
    const effectiveMult = tier ? tier.costMultiplier : ante ? (boostTier?.costMultiplier ?? 1.5) : 1
    const baseStake = round2(Math.max(0.5, betStake))
    const debit = round2(baseStake * effectiveMult)

    if (!placeStake(debit, workspaceGame)) {
      playSound('lose')
      pushToast({
        id: `slot-bal-${Date.now()}`,
        title: 'Insufficient Practice Credits',
        message: 'Lower your stake or refill GC practice credits from the wallet.',
        tone: 'warning',
        createdAt: Date.now(),
      })
      return false
    }

    playSound('chip')
    const isFeatureEntry = Boolean(tier && (tier.id === 'standard' || tier.id === 'super'))
    const activeTierId: FeatureBuyTier['id'] | undefined = tier?.id ?? (ante ? 'boost' : undefined)
    const startMult = tier?.startMultiplier ?? 1

    setHoldAndWinLive(null)
    setBookSpecialSymbolId(null)
    setActiveSpots(null)
    setCollectorTrailStep(0)
    setGlobalOrbMult(0)
    setRoamingWilds(null)

    pendingRef.current = {
      stake: baseStake,
      roundDebit: debit,
      roundPayout: 0,
      freeRemaining: 0,
      freeTotal: 0,
      freeSpinsPlayed: 0,
      peakMultiplier: startMult,
      featureTier: activeTierId,
      featureTrigger: isFeatureEntry,
      bonusTriggeredInRound: false,
      globalMultiplier: startMult,
      stickyWildReels: [],
      spots: {},
      globalOrbMult: 0,
      trailStep: 0,
      roamingWilds: [],
    }
    setStake(baseStake)
    setGlobalMult(startMult)
    setBusy(true)
    queue(() =>
      cabinetRef.current?.spin(speedRef.current, {
        featureTier: activeTierId,
        guaranteedScatters: tier?.guaranteedScatters ?? 0,
        persistentMultiplier: startMult,
      }),
    )
    return true
  }, [ante, busy, clearBanner, placeStake, preBonusOffer, pushToast, queue, template.featureBuyTiers, workspaceGame])

  useEffect(() => {
    startPaidSpinRef.current = startPaidSpin
  }, [startPaidSpin])

  const handlePrimarySpin = useCallback(() => {
    setBigWin(null)
    if (preBonusOffer) {
      launchPreBonusOffer(preBonusOffer)
      return
    }
    if (holdSessionRef.current) {
      stepHoldAndWinRespin()
      return
    }
    if (busy || pendingRef.current) {
      cabinetRef.current?.slamStop()
      return
    }
    startPaidSpin(stake)
  }, [busy, launchPreBonusOffer, preBonusOffer, stake, startPaidSpin, stepHoldAndWinRespin])

  const handleStartAuto = useCallback((cfg: AutoSpinConfig) => {
    if (busy || freeSpins > 0 || preBonusOffer) return
    setAutoConfig(cfg)
    autoConfigRef.current = cfg
    autoActiveRef.current = true
    autoNetRef.current = 0
    const initialCount = cfg.count === 'infinite' ? null : cfg.count
    autoRemainingRef.current = initialCount
    setAutoActive(true)
    setAutoRemaining(initialCount)
    const ok = startPaidSpin(stake)
    if (!ok) stopAutoSpin('Insufficient practice balance.')
  }, [busy, freeSpins, preBonusOffer, stake, startPaidSpin, stopAutoSpin])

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

  // Spacebar: spin when idle, launch bonus on pre-bonus card, or slam-stop mid-spin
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
      } else if (holdSessionRef.current) {
        stepHoldAndWinRespin()
      } else if (busy || pendingRef.current) {
        cabinetRef.current?.slamStop()
      } else if (!autoActiveRef.current) {
        startPaidSpin(stake)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [busy, launchPreBonusOffer, preBonusOffer, stake, startPaidSpin, stepHoldAndWinRespin])

  const handleJumpToSlot = useCallback((nextId: SlotTemplateId) => {
    if (nextId === 'tome-of-life') {
      navigate('/tome-of-life')
      return
    }
    if (standalone) {
      navigate(slotRouteForId(nextId))
      return
    }
    setTemplateId(nextId)
    resetTemplateSession()
  }, [navigate, resetTemplateSession, standalone])

  const speedLabel = speed === 'normal' ? 'Normal' : speed === 'turbo' ? 'Turbo' : 'Instant'
  const boostTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'boost'),
    [template.featureBuyTiers],
  )
  const standardTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'standard') ?? template.featureBuyTiers[1],
    [template.featureBuyTiers],
  )
  const quickBuyPreviewDebit = round2(stake * (standardTier?.costMultiplier ?? 75))

  const telemetryCards = useMemo(() => {
    const cards: Array<[string, string]> = []
    if (template.signatureMechanic === 'hold-and-win') {
      cards.push([
        'Vault Coins',
        holdAndWinLive
          ? `${holdAndWinLive.lockedCoins.length} locked · ${holdAndWinLive.respinsLeft}/3 RS`
          : lastEvaluation?.holdAndWin?.lockedCoins.length
            ? `${lastEvaluation.holdAndWin.lockedCoins.length} coin${lastEvaluation.holdAndWin.lockedCoins.length === 1 ? '' : 's'}`
            : '3+ Locks Vault',
      ])
    } else if (template.signatureMechanic === 'collector-trail') {
      cards.push(['Fisherman Trail', `${collectorTrailStep}/12 · ${lastEvaluation?.collectorTrail?.stageMultiplier ?? 1}×`])
    } else if (template.signatureMechanic === 'multiplier-spots') {
      const spotVals = Object.values(activeSpots ?? lastEvaluation?.multiplierSpots ?? {})
      const maxSpot = spotVals.length > 0 ? Math.max(...spotVals) : 0
      cards.push(['Active Spots', maxSpot > 0 ? `${spotVals.length} · Peak ${maxSpot}×` : 'Up to 128×'])
    } else if (template.signatureMechanic === 'orb-accumulator') {
      cards.push(['Orb Accumulator', globalOrbMult > 0 ? `${globalOrbMult}× Global` : '2×–500× Orbs'])
    } else if (template.signatureMechanic === 'charge-meter') {
      const cm = lastEvaluation?.chargeMeter
      cards.push(['Charge Meter', cm ? `${cm.charge}/${cm.maxCharge} · Stage ${cm.stage}` : '0/20 · 4 Stages'])
    } else if (template.signatureMechanic === 'book-expand') {
      const symLabel = bookSpecialSymbolId
        ? template.symbols.find((s) => s.id === bookSpecialSymbolId)?.label ?? 'SPECIAL'
        : 'Awaiting Bonus'
      cards.push(['Book Special', symLabel])
    } else if (template.mechanicFamily === 'megaways') {
      cards.push(['Ways to Win', lastEvaluation ? `${lastEvaluation.waysToWin.toLocaleString()} ways` : 'Up to 117,649'])
    } else if (template.mechanicFamily === 'expanding-wilds') {
      const duelSum = lastEvaluation?.duelMultipliers.reduce((s, d) => s + d.value, 0) ?? 0
      cards.push([
        'Wild / Duel Boost',
        lastEvaluation && lastEvaluation.expandedWildReels.length > 0
          ? `${lastEvaluation.expandedWildReels.length} reel${lastEvaluation.expandedWildReels.length === 1 ? '' : 's'} · ${duelSum}×`
          : `Up to ${template.duelMaxMultiplier ?? 25}×`,
      ])
    } else {
      cards.push(['Signature', template.mechanicBadge])
    }

    cards.push(['Multiplier', lastEvaluation ? formatMultiplier(lastEvaluation.effectiveMultiplier) : `${globalMult}×`])
    cards.push(['Last Return', lastEvaluation ? formatCredits(lastEvaluation.totalPayout) : '0.00 GC'])
    cards.push([
      'Status',
      holdAndWinLive
        ? `Hold & Win (${holdAndWinLive.respinsLeft}/3)`
        : freeSpins > 0
          ? `Free Spins (${freeSpins})`
          : busy
            ? `Spinning · ${speedLabel}`
            : `Ready · ${speedLabel}`,
    ])
    return cards
  }, [
    activeSpots,
    bookSpecialSymbolId,
    busy,
    collectorTrailStep,
    freeSpins,
    globalMult,
    globalOrbMult,
    holdAndWinLive,
    lastEvaluation,
    speedLabel,
    template,
  ])

  const sigHighlights = useMemo(
    () => mechanicHighlights(template.signatureMechanic),
    [template.signatureMechanic],
  )

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <main className="mx-auto max-w-[1440px] px-3 py-3 sm:px-5 lg:px-6">
        {/* Top Cinema Breadcrumb & Slot Header Bar */}
        <header
          className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-[var(--bg-panel)]/90 px-3.5 py-2 shadow-lg backdrop-blur-md"
          style={{ borderColor: `${template.atmosphere.accentHex}38` }}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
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
              className="text-xs font-bold text-[var(--text-secondary)] transition hover:text-[var(--accent-gold)]"
            >
              Slots
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <h1 className="truncate text-sm font-black text-[var(--text-primary)] sm:text-base">
              {template.title}
            </h1>
            <span
              className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
              style={{ color: template.atmosphere.accentHex }}
            >
              {template.mechanicBadge}
            </span>
            <span className="hidden rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] md:inline">
              {template.mechanicFamily === 'megaways' ? `${template.reels}×(2–6)+Top` : `${template.reels}×${template.rows}`} · {template.volatility}
            </span>
            <span className="rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-gold)]">
              Max {template.maxWin}
            </span>
            <span className="hidden rounded-md border border-[var(--accent-primary)]/25 bg-[var(--accent-primary)]/10 px-2 py-0.5 text-[10px] font-bold text-[var(--accent-primary)] tabular-nums sm:inline">
              {template.nominalRtpPct.toFixed(1)}% RTP
            </span>

            {!standalone && (
              <select
                aria-label="Switch studio slot"
                disabled={busy || freeSpins > 0}
                value={templateId}
                onChange={(e) => {
                  setTemplateId(e.target.value as SlotTemplateId)
                  resetTemplateSession()
                }}
                className="ml-1 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 text-xs font-semibold text-[var(--text-primary)] disabled:opacity-40"
              >
                {studioTemplateIds.map((id) => (
                  <option key={id} value={id}>
                    {slotTemplates[id].title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {collectMode && (
              <button
                type="button"
                onClick={() => setBonusHuntOpen(true)}
                className="inline-flex items-center gap-1 rounded-full border border-amber-400/55 bg-amber-500/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200"
              >
                <BookmarkCheck className="h-3 w-3 text-amber-300" />
                Collect On
              </button>
            )}

            {freeSpins > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-violet-300/50 bg-violet-500/20 px-2.5 py-1 text-[11px] font-bold text-violet-100 tabular-nums">
                <Flame className="h-3.5 w-3.5 text-fuchsia-300" />
                FS {freeSpins} · {globalMult}×
              </span>
            )}

            {holdAndWinLive && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-100 tabular-nums">
                <Coins className="h-3.5 w-3.5 text-amber-300" />
                VAULT {holdAndWinLive.respinsLeft}/3 · {formatCredits(holdAndWinLive.totalValue)}
              </span>
            )}

            <div className="no-scrollbar hidden items-center gap-1 overflow-x-auto lg:flex">
              {results.slice(0, 5).map((item) => (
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
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                playSound('click')
                togglePinnedGame(workspaceGame)
              }}
              aria-label={pinned ? `Unpin ${template.title}` : `Pin ${template.title}`}
              aria-pressed={pinned}
              className={`grid h-8 w-8 place-items-center rounded-lg border border-[var(--border)] transition ${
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
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-[var(--accent-primary)]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Fairness</span>
            </button>
          </div>
        </header>

        {/* FULL-WIDTH 16:9 CINEMA CABINET + WELDED BOTTOM AAA CONSOLE */}
        <section
          ref={cinemaRef}
          aria-label={`${template.title} 16:9 cinema stage`}
          className={`overflow-hidden rounded-2xl border bg-[#060912] shadow-2xl ${
            isFullscreen ? 'flex h-screen flex-col justify-between rounded-none border-0' : ''
          }`}
          style={{
            borderColor: `${template.atmosphere.accentHex}48`,
            boxShadow: `0 0 64px ${template.atmosphere.accentHex}24`,
          }}
        >
          {/* 16:9 Full-Width Stage */}
          <div
            onClick={() => {
              if (preBonusOffer) return
              if (holdSessionRef.current) {
                stepHoldAndWinRespin()
              } else if (busy) {
                cabinetRef.current?.slamStop()
              }
            }}
            className={`relative w-full overflow-hidden bg-[#060912] ${
              isFullscreen
                ? 'flex-1'
                : 'h-[450px] sm:h-[510px] lg:aspect-[16/9] lg:h-auto lg:max-h-[72vh] lg:min-h-[500px]'
            } ${busy && !preBonusOffer ? 'cursor-pointer' : ''}`}
          >
            <PixiSlotCabinet
              ref={cabinetRef}
              templateId={templateId}
              stake={stake}
              spinSpeed={speed}
              freeSpins={freeSpins}
              globalMultiplier={globalMult}
              holdAndWinState={holdAndWinLive}
              bookSpecialSymbolId={bookSpecialSymbolId}
              activeSpots={activeSpots}
              collectorTrailStep={collectorTrailStep}
              globalOrbMultiplier={globalOrbMult}
              roamingWilds={roamingWilds}
              onSpinComplete={handleSpinComplete}
              onOpenFeatureBuy={openFeatureBuyModal}
              cinemaMode={true}
              ariaLabel={`${template.title} practice-credit slot cabinet`}
              className="h-full w-full"
            />

            {/* Floating Hold & Win Respin Button (Vault Rush) */}
            {holdAndWinLive && (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    stepHoldAndWinRespin()
                  }}
                  className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-amber-300/80 bg-[#0d121f]/92 px-4 py-2 text-xs font-black text-amber-200 shadow-2xl backdrop-blur-md transition hover:bg-amber-500/25"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Respin Vault ({holdAndWinLive.respinsLeft}/3 Left)
                </button>
              </div>
            )}

            {/* Non-blocking Pre-Bonus Interactive Card (Start / 1-of-3 Mystery Chests / Save to Bonus Hunt) */}
            {preBonusOffer && (
              <div
                className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center"
                role="region"
                aria-label="Free Spins Pre-Bonus Options"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto w-full max-w-lg rounded-2xl border bg-[#090e1c]/95 p-4 text-white shadow-[0_24px_64px_rgba(0,0,0,0.8)] backdrop-blur-xl"
                  style={{ borderColor: `${template.atmosphere.accentHex}99` }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p
                        className="text-[10px] font-black uppercase tracking-[0.22em]"
                        style={{ color: template.atmosphere.accentHex }}
                      >
                        Free Spins Unlocked · Pre-Bonus Pick
                      </p>
                      <h3 className="mt-0.5 text-lg font-black text-white">
                        {preBonusOffer.freeSpins} Free Spins · {preBonusOffer.startMultiplier}× Start
                      </h3>
                      {preBonusOffer.chosenBookLabel && (
                        <p className="text-xs font-bold text-amber-300">
                          Special Expanding Symbol: {preBonusOffer.chosenBookLabel}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => launchPreBonusOffer(preBonusOffer)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 px-3.5 py-2 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-110"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Start Free Spins
                    </button>
                  </div>

                  {/* 1-Click Mystery Chest Pick */}
                  <div className="mt-3 rounded-xl border border-white/10 bg-black/35 p-2.5">
                    <p className="mb-2 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
                      <Gift className="h-3.5 w-3.5" />
                      Pick 1 of 3 Mystery Chests (+2/+4 Spins or +1×/+2× Mult)
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {[0, 1, 2].map((chestIdx) => (
                        <button
                          key={chestIdx}
                          type="button"
                          onClick={() => {
                            const reward = rollPreBonusChest(
                              template.id,
                              chestIdx,
                              sequenceRef.current++,
                            )
                            launchPreBonusOffer(preBonusOffer, reward)
                          }}
                          className="group flex flex-col items-center justify-center rounded-xl border border-amber-400/40 bg-gradient-to-b from-amber-500/20 to-amber-900/15 px-2 py-2.5 text-center transition hover:scale-[1.03] hover:border-amber-300 hover:bg-amber-400/25"
                        >
                          <Gift className="h-5 w-5 text-amber-300 transition group-hover:scale-110" />
                          <span className="mt-1 text-[11px] font-black text-amber-100">
                            Chest {chestIdx + 1}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Save to Bonus Hunt option */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">
                      Single click launches immediately · Space also starts.
                    </span>
                    <button
                      type="button"
                      onClick={() => bankOfferToBonusHunt(preBonusOffer)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition ${
                        collectMode
                          ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_20px_rgba(251,191,36,0.45)] hover:brightness-110'
                          : 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                      }`}
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      Save to Bonus Hunt
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Non-blocking Bonus Intro / Bonus Recap floating toast card */}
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
                  className="pointer-events-auto flex max-w-lg cursor-pointer items-center gap-3 rounded-2xl border bg-[#090e1a]/94 px-4 py-2.5 shadow-2xl backdrop-blur-md transition hover:scale-[1.01]"
                  style={{ borderColor: `${template.atmosphere.accentHex}99` }}
                >
                  <div
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
                    style={{ background: `${template.atmosphere.accentHex}25`, color: template.atmosphere.accentHex }}
                  >
                    {bonusBanner.kind === 'intro' ? <Sparkles className="h-4 w-4" /> : <Award className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className="text-[10px] font-black uppercase tracking-[.18em]"
                      style={{ color: template.atmosphere.accentHex }}
                    >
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
                        if (next) {
                          navigate(slotRouteForId(next.slotId))
                        }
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
            currentSlotId={templateId}
            accentHex={template.atmosphere.accentHex}
            balance={balance}
            lastWin={lastWin}
            winPulseKey={winPulseKey}
            stake={stake}
            onStakeChange={setStake}
            ante={ante}
            anteLabel={boostTier?.label ? 'Ante' : 'Ante'}
            anteMultiplier={boostTier?.costMultiplier ?? 1.5}
            onToggleAnte={() => setAnte((v) => !v)}
            featureBuyCostGc={quickBuyPreviewDebit}
            featureBuyTierCount={template.featureBuyTiers.length}
            onOpenFeatureBuy={openFeatureBuyModal}
            speed={speed}
            onSelectSpeed={selectSpeed}
            spinning={busy && !preBonusOffer}
            freeSpinsRemaining={freeSpins}
            freeSpinsTotal={freeSpinsTotal}
            holdAndWinRespinsLeft={holdAndWinLive ? holdAndWinLive.respinsLeft : null}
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

        {/* Full-Width Live Mechanic Telemetry Strip (Zero Truncated Stats) */}
        <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {telemetryCards.map(([label, value]) => (
            <div
              key={label}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-2"
            >
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {label}
              </p>
              <p className="truncate text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
                {value}
              </p>
            </div>
          ))}
        </div>

        {/* Live Practice Feed & Fairness Footer */}
        <div className="mt-5">
          <LiveBetsTable currentGame={workspaceGame} />
        </div>
      </main>

      <BonusHuntDrawer
        open={bonusHuntOpen}
        onClose={() => setBonusHuntOpen(false)}
        currentSlotId={templateId}
        onJumpToSlot={(id) => handleJumpToSlot(id)}
      />

      <FairnessModal
        open={fairnessOpen}
        onClose={() => setFairnessOpen(false)}
        game={workspaceGame}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        onClose={() => setBigWin(null)}
      />

      {/* Multi-Tier Practice Feature Buy Modal */}
      {featureBuyOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`${template.title} practice feature buy`}
          onClick={() => setFeatureBuyOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-3xl border bg-[var(--bg-panel)] p-5 shadow-2xl"
            style={{ borderColor: `${template.atmosphere.accentHex}55` }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p
                  className="text-[10px] font-black uppercase tracking-[.2em]"
                  style={{ color: template.atmosphere.accentHex }}
                >
                  Practice Feature Buy · 100% GC Credits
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
                const affordable = balance >= tierCost && !busy
                const isSuper = tier.id === 'super'
                const isStandard = tier.id === 'standard'
                return (
                  <div
                    key={tier.id}
                    className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center ${
                      isSuper
                        ? 'border-amber-400/55 bg-gradient-to-r from-amber-500/12 via-fuchsia-500/10 to-transparent'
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
                      <div className="mt-1.5 flex flex-wrap gap-2 text-[10px] text-[var(--text-muted)]">
                        {tier.guaranteedScatters ? (
                          <span className="rounded bg-black/30 px-1.5 py-0.5 text-slate-200">
                            {tier.guaranteedScatters} Guaranteed Scatters
                          </span>
                        ) : null}
                        {tier.startMultiplier ? (
                          <span className="rounded bg-black/30 px-1.5 py-0.5 text-amber-200">
                            {tier.startMultiplier}× Start Multiplier
                          </span>
                        ) : null}
                      </div>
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
              Uses virtual GC practice credits only. No real money is wagered or paid out.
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
          aria-label={`${template.title} rules and paytable`}
          onClick={() => setPaytableOpen(false)}
        >
          <div
            className="max-h-[86vh] w-full max-w-2xl overflow-auto rounded-3xl border border-[var(--accent-gold)]/35 bg-[var(--bg-panel)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[.2em] text-[var(--accent-gold)]">
                  Rules, Signature Mechanic &amp; Paytable
                </p>
                <h3 className="mt-1 text-xl font-black text-[var(--text-primary)]">{template.title}</h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {template.mechanicBadge} · {template.nominalRtpPct.toFixed(1)}% Nominal RTP · {template.volatility} Volatility · Max {template.maxWin}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaytableOpen(false)}
                aria-label="Close rules and paytable"
                className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="mt-4 rounded-2xl border bg-[var(--bg-canvas)]/75 p-3.5"
              style={{ borderColor: `${template.atmosphere.accentHex}45` }}
            >
              <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--text-primary)]">
                <Layers className="h-4 w-4" style={{ color: template.atmosphere.accentHex }} />
                {template.mechanicLabel}
              </div>
              <p className="mt-1.5 text-xs leading-5 text-[var(--text-secondary)]">{template.mechanicDescription}</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {sigHighlights.map((item) => (
                  <div key={item.label} className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-2.5">
                    <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: template.atmosphere.accentHex }}>
                      {item.label}
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">{item.detail}</p>
                  </div>
                ))}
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
                    className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/65 px-3 py-2.5"
                  >
                    {symbol.proceduralRank ? (
                      <span
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border text-base font-black tracking-tight shadow-inner"
                        style={{
                          borderColor: `${template.atmosphere.accentHex}aa`,
                          background: 'linear-gradient(180deg, #243247 0%, #090f1a 100%)',
                          color: template.atmosphere.accentHex,
                          textShadow: '0 2px 4px rgba(0,0,0,0.85)',
                        }}
                      >
                        {symbol.label}
                      </span>
                    ) : (
                      <img
                        src={symbol.asset}
                        alt={symbol.label}
                        className="h-10 w-10 shrink-0 rounded-lg bg-black/40 object-contain p-0.5"
                      />
                    )}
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
                        {template.reels >= 6 && symbol.payouts[6] ? ` · 6× ${symbol.payouts[6]}` : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-[var(--accent-primary)]/25 bg-[var(--accent-primary)]/5 p-3 text-xs leading-5 text-[var(--text-secondary)]">
              <BookOpen className="mr-1.5 inline h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Landing 3+ Scatter symbols awards <strong>{template.freeSpinCount} Free Spins</strong> (plus +2 per extra scatter).
              Multi-tier Practice Feature Buy lets you test Boost, Standard, or Super bonus rounds using virtual GC practice credits only.
              {' '}{template.rtpDisclosure}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
