import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Award,
  BookOpen,
  Coins,
  Flame,
  Grid3X3,
  HelpCircle,
  Layers,
  RotateCw,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { bgmEngine, playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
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

const SLOT_BGM_FOLDERS: Record<SlotTemplateId, string> = {
  'vault-rush': 'vault',
  'river-catcher': 'catcher',
  'dust-rail': 'western',
  'storm-banner': 'mythic',
  'bassline-bonus': 'rock',
  'scarab-spin': 'mythic',
  bars: 'bars',
  'blue-samurai': 'cyber',
  'wanted-revelation': 'wanted',
  'gates-ascent': 'olympus',
  'bass-bayou': 'bayou',
  'mummy-cascade': 'mummy',
  'phoenix-megaways': 'phoenix',
  'mansion-megaways': 'mansion',
  'ghostblade-strike': 'ronin',
  'iron-fist': 'iron',
  'coop-cluck': 'coop',
  'miko-spirit': 'spirit',
  'forge-anvil': 'forge',
  'gummy-drops': 'gummy',
  'tome-of-life': 'mummy',
}

type AutoOutcome = { profit: number; won: boolean }

type BonusBanner = {
  kind: 'intro' | 'recap'
  badge: string
  title: string
  subtitle: string
  detail?: string
}

type PendingSpin = {
  stake: number
  roundDebit: number
  roundPayout: number
  freeRemaining: number
  freeSpinsPlayed: number
  peakMultiplier: number
  featureTier?: FeatureBuyTier['id']
  featureTrigger: boolean
  globalMultiplier: number
  stickyWildReels: number[]
  bookSpecialSymbolId?: string
  spots: Record<string, number>
  globalOrbMult: number
  trailStep: number
  roamingWilds: RoamingWild[]
  onSettled?: (outcome: AutoOutcome) => void
}

type HoldSession = {
  state: HoldAndWinState
  initialCreditedValue: number
  respinIndex: number
  pending: PendingSpin
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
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
  const cabinetRef = useRef<PixiSlotCabinetHandle>(null)
  const pendingRef = useRef<PendingSpin | null>(null)
  const holdSessionRef = useRef<HoldSession | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sequenceRef = useRef(0)

  const resolvedInitial: SlotTemplateId =
    initialTemplateId && slotTemplates[initialTemplateId] ? initialTemplateId : 'vault-rush'

  const turboMode = useWalletStore((state) => state.turboMode)
  const setTurboMode = useWalletStore((state) => state.setTurboMode)
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)

  const [templateId, setTemplateId] = useState<SlotTemplateId>(resolvedInitial)
  const [instantMode, setInstantMode] = useState(false)
  const [ante, setAnte] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cabinetStake, setCabinetStake] = useState(10)
  const [freeSpins, setFreeSpins] = useState(0)
  const [globalMult, setGlobalMult] = useState(1)
  const [results, setResults] = useState<BetResult[]>([])
  const [paytableOpen, setPaytableOpen] = useState(false)
  const [featureBuyOpen, setFeatureBuyOpen] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [bonusBanner, setBonusBanner] = useState<BonusBanner | null>(null)
  const [lastEvaluation, setLastEvaluation] = useState<SlotEvaluation | null>(null)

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

  const showBanner = useCallback((banner: BonusBanner, durationMs = 3400) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    setBonusBanner(banner)
    bannerTimerRef.current = setTimeout(() => {
      setBonusBanner(null)
      bannerTimerRef.current = null
    }, durationMs)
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
    setPaytableOpen(false)
    setFeatureBuyOpen(true)
    playSound('click')
  }, [])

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

  const resetTemplateSession = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    holdSessionRef.current = null
    setHoldAndWinLive(null)
    setBookSpecialSymbolId(null)
    setActiveSpots(null)
    setCollectorTrailStep(0)
    setGlobalOrbMult(0)
    setRoamingWilds(null)
    setLastEvaluation(null)
    setBigWin(null)
    clearBanner()
    setFreeSpins(0)
    setGlobalMult(1)
  }, [clearBanner])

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
    if (pendingRef.current?.onSettled) {
      pendingRef.current.onSettled({ profit: 0, won: false })
      pendingRef.current = null
    }
    holdSessionRef.current = null
    bgmEngine.stopBgm()
  }, [])

  const template = slotTemplates[templateId]
  const workspaceGame = (standalone ? templateId : 'slots') as GameSlug

  useEffect(() => {
    const bgmFolder =
      (template as { bgmFolder?: string }).bgmFolder ||
      SLOT_BGM_FOLDERS[template.id] ||
      template.id
    const inBonus = freeSpins > 0 || Boolean(holdAndWinLive?.triggered)
    bgmEngine.playSlotBgm(bgmFolder, inBonus ? 'bonus' : 'idle')
  }, [freeSpins, holdAndWinLive?.triggered, template])

  // Spacebar slam-stop mid-spin (and clear any open big-win banner)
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
      setBigWin(null)
      if (busy || pendingRef.current) {
        event.preventDefault()
        event.stopImmediatePropagation()
        cabinetRef.current?.slamStop()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [busy])

  const addResult = useCallback((result: SlotEvaluation, stake: number, freeSpin: boolean) => {
    const entry = makeResult(result, stake, workspaceGame, templateId, freeSpin)
    entry.id = `slots-${Date.now().toString(36)}-${sequenceRef.current++}`
    setResults((current) => [entry, ...current].slice(0, 8))
    setLastEvaluation(result)
    if (result.totalPayout >= stake * 10 && stake > 0) {
      setBigWin({ amount: round2(result.totalPayout), multiplier: result.totalPayout / stake })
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

  const finishOrContinue = useCallback((pending: PendingSpin) => {
    if (pending.freeRemaining > 0) {
      setFreeSpins(pending.freeRemaining)
      setGlobalMult(pending.globalMultiplier)
      queue(startFreeSpin)
      return
    }
    if (pending.freeSpinsPlayed > 0) {
      showBanner(
        {
          kind: 'recap',
          badge: 'BONUS COMPLETE',
          title: `${formatCredits(pending.roundPayout)} Won`,
          subtitle: `${pending.freeSpinsPlayed} Free Spins · Peak ${formatMultiplier(pending.peakMultiplier)}`,
          detail: 'All virtual practice-credit returns credited.',
        },
        4200,
      )
      if (pending.roundPayout >= pending.stake * 10) {
        playSound('slotCoinShower')
      }
    }
    setFreeSpins(0)
    setGlobalMult(1)
    setBookSpecialSymbolId(null)
    setActiveSpots(null)
    setCollectorTrailStep(0)
    setGlobalOrbMult(0)
    setRoamingWilds(null)
    const resolver = pending.onSettled
    const profit = round2(pending.roundPayout - pending.roundDebit)
    pendingRef.current = null
    setBusy(false)
    resolver?.({ profit, won: profit > 0 })
  }, [queue, showBanner, startFreeSpin])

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

      // Keep final locked board visible briefly, then conclude round or proceed to Free Spins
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
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        peakMultiplier: nextPeak,
        freeRemaining: newlyAwarded,
        featureTrigger: false,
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
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        freeRemaining: remaining,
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
        freeSpinsPlayed: 0,
        peakMultiplier: Math.max(nextPeak, startMult),
        featureTrigger: false,
        globalMultiplier: startMult,
        stickyWildReels: evaluation.expandedWildReels.slice(0, 2),
        bookSpecialSymbolId: chosenBookId,
        spots: nextSpots,
        globalOrbMult: nextOrbMult,
        trailStep: nextTrail,
        roamingWilds: nextRoaming,
      }
      pendingRef.current = nextPending
      setFreeSpins(newlyAwarded)
      setGlobalMult(startMult)
      showBanner(
        {
          kind: 'intro',
          badge: 'FREE SPINS UNLOCKED',
          title: `${newlyAwarded} Free Spins Awarded`,
          subtitle: chosenBookLabel
            ? `Special Expanding Symbol: ${chosenBookLabel}`
            : `${template.mechanicBadge} · ${startMult}× Start Multiplier`,
        },
        3000,
      )
      queue(startFreeSpin)
      return
    }

    finishOrContinue({ ...pending, roundPayout: updatedPayout, peakMultiplier: nextPeak })
  }, [
    addResult,
    creditReturn,
    finishOrContinue,
    queue,
    showBanner,
    startFreeSpin,
    stepHoldAndWinRespin,
    template.freeSpinCount,
    template.id,
    template.mechanicBadge,
    template.signatureMechanic,
    template.symbols,
    templateId,
    workspaceGame,
  ])

  const startPaidSpin = useCallback((
    stake: number,
    options?: {
      tier?: FeatureBuyTier
      onSettled?: (outcome: AutoOutcome) => void
    },
  ): boolean => {
    setBigWin(null)
    clearBanner()
    setFeatureBuyOpen(false)
    setPaytableOpen(false)

    if (busy || pendingRef.current || holdSessionRef.current || !cabinetRef.current) {
      options?.onSettled?.({ profit: 0, won: false })
      return false
    }

    const tier = options?.tier
    const boostTier = template.featureBuyTiers.find((t) => t.id === 'boost')
    const effectiveMult = tier ? tier.costMultiplier : ante ? (boostTier?.costMultiplier ?? 1.5) : 1
    const baseStake = round2(stake)
    const debit = round2(baseStake * effectiveMult)

    if (!placeStake(debit, workspaceGame)) {
      playSound('lose')
      options?.onSettled?.({ profit: 0, won: false })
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
      freeSpinsPlayed: 0,
      peakMultiplier: startMult,
      featureTier: activeTierId,
      featureTrigger: isFeatureEntry,
      globalMultiplier: startMult,
      stickyWildReels: [],
      spots: {},
      globalOrbMult: 0,
      trailStep: 0,
      roamingWilds: [],
      onSettled: options?.onSettled,
    }
    setCabinetStake(baseStake)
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
  }, [ante, busy, clearBanner, placeStake, queue, template.featureBuyTiers, workspaceGame])

  const handlePlay = useCallback((stake: number) => {
    setBigWin(null)
    if (holdSessionRef.current) {
      stepHoldAndWinRespin()
      return
    }
    if (busy || pendingRef.current) {
      cabinetRef.current?.slamStop()
      return
    }
    startPaidSpin(stake)
  }, [busy, startPaidSpin, stepHoldAndWinRespin])

  const handleAutoTick = useCallback(async (): Promise<AutoOutcome> => {
    setBigWin(null)
    const stake = readDockStake(workspaceGame, cabinetStake)
    return new Promise<AutoOutcome>((resolve) => {
      startPaidSpin(stake, { onSettled: resolve })
    })
  }, [cabinetStake, startPaidSpin, workspaceGame])

  const handleBuyTier = useCallback((tier: FeatureBuyTier) => {
    const stake = readDockStake(workspaceGame, cabinetStake)
    if (tier.id === 'boost') {
      setAnte(true)
      setFeatureBuyOpen(false)
      startPaidSpin(stake, { tier })
      return
    }
    startPaidSpin(stake, { tier })
  }, [cabinetStake, startPaidSpin, workspaceGame])

  const speedLabel = speed === 'normal' ? 'Normal' : speed === 'turbo' ? 'Turbo' : 'Instant'
  const boostTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'boost'),
    [template.featureBuyTiers],
  )
  const standardTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'standard') ?? template.featureBuyTiers[1],
    [template.featureBuyTiers],
  )
  const activeDockStake = readDockStake(workspaceGame, cabinetStake)
  const quickBuyPreviewDebit = round2(activeDockStake * (standardTier?.costMultiplier ?? 75))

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
    <>
      <GameWorkspace
        game={workspaceGame}
        onPlay={handlePlay}
        results={results}
        activeRound={false}
        supportsAuto
        onAutoTick={handleAutoTick}
        turboMode={turboMode}
        betDockChildren={(
          <>
            {standalone ? (
              <div className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-2.5">
                <img
                  src={template.cover}
                  alt={`${template.title} cover`}
                  className="h-14 w-11 shrink-0 rounded-lg object-cover ring-1 ring-white/15"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-[var(--text-primary)]">{template.title}</p>
                  <p className="truncate text-[11px] text-[var(--text-secondary)]">{template.mechanicBadge}</p>
                  <div className="mt-1 flex items-center gap-1.5 text-[10px]">
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)]">{template.volatility}</span>
                    <span className="font-semibold" style={{ color: template.atmosphere.accentHex }}>Max {template.maxWin}</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-3">
                <p className="text-[10px] uppercase tracking-[.18em] text-[var(--text-muted)]">Slot Studio Selector</p>
                <label className="mt-2 block text-xs text-[var(--text-secondary)]" htmlFor="slot-template">Cabinet ({studioTemplateIds.length} titles)</label>
                <select
                  id="slot-template"
                  disabled={busy}
                  value={templateId}
                  onChange={(event) => {
                    setTemplateId(event.target.value as SlotTemplateId)
                    resetTemplateSession()
                  }}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-2 text-xs text-[var(--text-primary)] disabled:opacity-40"
                >
                  {studioTemplateIds.map((id) => (
                    <option key={id} value={id}>
                      {slotTemplates[id].title} — {slotTemplates[id].mechanicBadge}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5">
              {(['normal', 'turbo', 'instant'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => selectSpeed(option)}
                  className={`rounded-lg border px-2 py-2 text-[10px] font-semibold capitalize transition ${
                    speed === option
                      ? 'border-[var(--accent-gold)]/70 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/50 text-[var(--text-secondary)] hover:border-white/25 hover:text-[var(--text-primary)]'
                  }`}
                  aria-pressed={speed === option}
                >
                  {option === 'turbo' ? '⚡ Turbo' : option}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/40 px-3 py-2">
              <div className="min-w-0">
                <span className="block text-xs font-medium text-[var(--text-primary)]">
                  {boostTier?.label ?? 'Ante Boost'} ({boostTier?.costMultiplier ?? 1.5}×)
                </span>
                <span className="block truncate text-[10px] text-[var(--text-muted)]">
                  {boostTier?.subtitle ?? 'Elevated scatter chance'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => { setAnte((value) => !value); playSound('click') }}
                aria-pressed={ante}
                aria-label="Toggle ante boost"
                className={`h-5 w-9 shrink-0 rounded-full p-0.5 transition ${ante ? 'bg-[var(--accent-gold)]' : 'bg-[var(--bg-surface-hover)]'}`}
              >
                <span className={`block h-4 w-4 rounded-full bg-white transition ${ante ? 'translate-x-4' : ''}`} />
              </button>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={openFeatureBuyModal}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-violet-300/45 bg-gradient-to-r from-violet-500/20 via-fuchsia-500/15 to-amber-500/15 px-3 py-2.5 text-xs font-bold text-violet-100 transition hover:border-violet-300/80 hover:from-violet-500/30 disabled:opacity-40"
            >
              <span className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                Practice Feature Buy
              </span>
              <span className="rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 tabular-nums">
                {template.featureBuyTiers.length} Tiers · {formatCredits(quickBuyPreviewDebit)}
              </span>
            </button>

            {holdAndWinLive && (
              <button
                type="button"
                onClick={stepHoldAndWinRespin}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300/80 bg-amber-400/20 px-3 py-2.5 text-xs font-extrabold text-amber-100 shadow-lg transition hover:bg-amber-400/30"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Respin Vault ({holdAndWinLive.respinsLeft}/3 Left)
              </button>
            )}

            <Link
              to="/slots-lobby"
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/40 px-3 py-2 text-xs text-[var(--text-secondary)] transition hover:border-[var(--accent-gold)]/50 hover:text-[var(--accent-gold)]"
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              Browse All 21 Slots
            </Link>

            {busy && !holdAndWinLive && (
              <button
                type="button"
                onClick={() => cabinetRef.current?.slamStop()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--accent-gold)]/70 bg-[var(--accent-gold)]/20 px-3 py-2.5 text-xs font-extrabold text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/30"
              >
                <Zap className="h-3.5 w-3.5 fill-current" />
                Slam Stop Reels (Space)
              </button>
            )}

            <p className="text-[10px] leading-4 text-[var(--text-muted)]">
              {busy
                ? holdAndWinLive
                  ? 'Vault Hold & Win active · click Respin Vault or wait for auto-respin.'
                  : 'Press Space or click the reels to slam stop.'
                : `Ready · ${speedLabel} speed · 100% GC practice credits`}
            </p>
          </>
        )}
      >
        <div className="space-y-2">
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-[var(--bg-panel)]/85 px-3.5 py-2"
            style={{ borderColor: `${template.atmosphere.accentHex}38` }}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-black text-[var(--text-primary)]">{template.title}</h2>
              <span
                className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                style={{ color: template.atmosphere.accentHex }}
              >
                {template.mechanicBadge}
              </span>
              <span className="hidden rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] sm:inline">
                {template.mechanicFamily === 'megaways' ? `${template.reels}×(2–6)+Top` : `${template.reels}×${template.rows}`} · {template.volatility}
              </span>
              <span className="rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-gold)]">
                Max {template.maxWin}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {freeSpins > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-violet-300/50 bg-violet-500/20 px-2.5 py-1 text-[11px] font-bold text-violet-100">
                  <Flame className="h-3.5 w-3.5 text-fuchsia-300" />
                  FS {freeSpins} · {globalMult}×
                </span>
              )}
              {holdAndWinLive && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-100">
                  <Coins className="h-3.5 w-3.5 text-amber-300" />
                  VAULT {holdAndWinLive.respinsLeft}/3 · {formatCredits(holdAndWinLive.totalValue)}
                </span>
              )}
              <button
                type="button"
                onClick={() => selectSpeed(speed === 'turbo' ? 'normal' : 'turbo')}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  speed === 'turbo' || speed === 'instant'
                    ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                    : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-white/30 hover:text-[var(--text-primary)]'
                }`}
              >
                <Zap className="h-3 w-3" />
                {speed === 'instant' ? 'Instant' : speed === 'turbo' ? 'Turbo On' : 'Turbo'}
              </button>
              <button
                type="button"
                onClick={openRulesModal}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/45 hover:text-[var(--accent-gold)]"
              >
                <HelpCircle className="h-3 w-3" />
                Rules & Paytable
              </button>
            </div>
          </div>

          <div
            onClick={() => {
              if (holdSessionRef.current) {
                stepHoldAndWinRespin()
              } else if (busy) {
                cabinetRef.current?.slamStop()
              }
            }}
            className={`relative overflow-hidden rounded-2xl border bg-[#070b14] ${busy ? 'cursor-pointer' : ''}`}
            style={{
              borderColor: `${template.atmosphere.accentHex}45`,
              boxShadow: `0 0 54px ${template.atmosphere.accentHex}22`,
            }}
          >
            <PixiSlotCabinet
              ref={cabinetRef}
              templateId={templateId}
              stake={cabinetStake}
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
              ariaLabel={`${template.title} practice-credit slot cabinet`}
              className={template.rows >= 5 ? 'h-[472px]' : 'h-[436px] sm:h-[452px]'}
            />

            {/* Non-blocking Bonus Intro / Bonus Recap floating toast card (never blocks spin!) */}
            {bonusBanner && (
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
                  className="pointer-events-auto flex max-w-md cursor-pointer items-center gap-3 rounded-2xl border bg-[#090e1a]/92 px-4 py-2.5 shadow-2xl backdrop-blur-md transition hover:scale-[1.01]"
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

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {telemetryCards.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]/75 px-3 py-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{label}</p>
                <p className="truncate text-xs font-bold text-[var(--text-primary)] tabular-nums">{value}</p>
              </div>
            ))}
          </div>
        </div>
      </GameWorkspace>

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
                  Base Stake: <strong className="text-[var(--text-primary)]">{formatCredits(activeDockStake)}</strong> · Balance:{' '}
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
                const tierCost = round2(activeDockStake * tier.costMultiplier)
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
                  Rules, Signature Mechanic & Paytable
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
    </>
  )
}
