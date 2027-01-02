import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  ArrowUpRight,
  Award,
  BookmarkCheck,
  Check,
  Copy,
  Crown,
  FastForward,
  Film,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import {
  bonusHuntStore,
  computeHuntSummary,
  computeHuntTelemetry,
  useBonusHuntStore,
  type QueuedBonusEntry,
  type RecordedReplay,
} from '../core/bonusHuntStore'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import { oddsModeStore, type OddsMode } from '../core/oddsModeStore'
import type { GameSlug } from '../core/types'
import { useWalletStore, walletStore } from '../core/walletStore'
import { getSlotTemplate, slotTemplates, type SlotTemplateId } from '../engines/slot'
import {
  chooseBookSpecialSymbol,
  clampBonusPayout,
  parseSlotMaxWin,
  spinSlot,
  type JumpingWild,
  type RoamingWild,
  type SlotEvaluation,
} from '../engines/slot/slotMath'

export interface BonusHuntDrawerProps {
  open: boolean
  onClose: () => void
  currentSlotId?: SlotTemplateId
  onJumpToSlot?: (slotId: SlotTemplateId, bonusEntry?: QueuedBonusEntry) => void
}

const MAX_MARATHON_SPINS_PER_BONUS = 60

interface MarathonBonusRuntime {
  entry: QueuedBonusEntry
  templateId: SlotTemplateId
  spinIndex: number
  totalSpins: number
  totalWonGc: number
  globalMultiplier: number
  peakSpinMult: number
  stickyWildReels: number[]
  spots: Record<string, number>
  globalOrbMult: number
  trailStep: number
  roamingWilds: RoamingWild[]
  jumpingWilds: JumpingWild[]
  unlockedRows: number
  bookSpecialSymbolId?: string
  bestEval: SlotEvaluation | null
  lastSpinWinGc: number
  lastSpinMult: number
  lastEventNote: string
}

type MarathonPhase = 'idle' | 'spinning' | 'between' | 'finale'
type MarathonSpeed = 1 | 3

interface MarathonState {
  phase: MarathonPhase
  huntSessionId: string
  paused: boolean
  speed: MarathonSpeed
  totalInRun: number
  completedInRun: number
  activeRuntime: MarathonBonusRuntime | null
  lastCompletedSummary: {
    slotTitle: string
    wonGc: number
    multiplier: number
    spinsPlayed: number
  } | null
}

const INITIAL_MARATHON_STATE: MarathonState = {
  phase: 'idle',
  huntSessionId: '',
  paused: false,
  speed: 1,
  totalInRun: 0,
  completedInRun: 0,
  activeRuntime: null,
  lastCompletedSummary: null,
}

function normalizeSlotTemplateId(slotId: string): SlotTemplateId {
  if (slotId === 'tome-of-life' || slotId === 'tomeoflife') return 'tome-of-life'
  return isKnownSlotId(slotId) ? slotId : getSlotTemplate(slotId).id
}

function gameSlugForSlot(slotId: string): GameSlug {
  if (slotId === 'tome-of-life' || slotId === 'tomeoflife') return 'tomeoflife'
  return 'slots'
}

function createMarathonRuntime(entry: QueuedBonusEntry, bonusOrder: number): MarathonBonusRuntime {
  const templateId = normalizeSlotTemplateId(entry.slotId)
  const template = getSlotTemplate(templateId)
  const bookSpecialSymbolId =
    template.signatureMechanic === 'book-expand'
      ? chooseBookSpecialSymbol(template.id, `marathon-book-${entry.id}-${bonusOrder}`)
      : undefined
  const startMult = Math.max(1, Number.isFinite(entry.globalMultiplier) ? entry.globalMultiplier : 1)
  const startSpins = Math.max(1, Math.min(MAX_MARATHON_SPINS_PER_BONUS, Math.floor(entry.freeSpins)))

  return {
    entry,
    templateId,
    spinIndex: 0,
    totalSpins: startSpins,
    totalWonGc: 0,
    globalMultiplier: startMult,
    peakSpinMult: startMult,
    stickyWildReels: [],
    spots: {},
    globalOrbMult: 0,
    trailStep: 0,
    roamingWilds: [],
    jumpingWilds: [],
    unlockedRows: template.signatureMechanic === 'xbomb-row-shatter' ? (template.minRows ?? 3) : template.rows,
    bookSpecialSymbolId,
    bestEval: null,
    lastSpinWinGc: 0,
    lastSpinMult: 0,
    lastEventNote: `${startSpins} Free Spins queued · Starting at ${startMult}×`,
  }
}

function stepMarathonSpin(
  runtime: MarathonBonusRuntime,
  oddsMode: OddsMode,
): {
  nextRuntime: MarathonBonusRuntime
  spinWinGc: number
  spinMult: number
  retriggerSpins: number
  finished: boolean
} {
  const template = getSlotTemplate(runtime.templateId)
  const evaluation = spinSlot(runtime.templateId, runtime.entry.stakeGc, {
    freeSpin: true,
    persistentMultiplier: runtime.globalMultiplier,
    stickyWildReels: runtime.stickyWildReels.length > 0 ? runtime.stickyWildReels : undefined,
    previousSpots: Object.keys(runtime.spots).length > 0 ? runtime.spots : undefined,
    previousGlobalOrbMult: runtime.globalOrbMult > 0 ? runtime.globalOrbMult : undefined,
    previousTrailStep: runtime.trailStep > 0 ? runtime.trailStep : undefined,
    previousRoamingWilds: runtime.roamingWilds.length > 0 ? runtime.roamingWilds : undefined,
    previousJumpingWilds: runtime.jumpingWilds.length > 0 ? runtime.jumpingWilds : undefined,
    previousUnlockedRows: runtime.unlockedRows,
    bookSpecialSymbolId: runtime.bookSpecialSymbolId,
    oddsMode,
  })

  const roundMaxWinCap = round2(runtime.entry.stakeGc * parseSlotMaxWin(template.maxWin))
  const capCheck = clampBonusPayout(runtime.totalWonGc, round2(evaluation.totalPayout), roundMaxWinCap)
  const spinWinGc = capCheck.effectivePayout
  const nextTotalWonGc = capCheck.nextRoundPayout
  const nextSpinIndex = runtime.spinIndex + 1
  const retriggerSpins = !capCheck.hitCap && evaluation.freeSpinsAwarded > 0 ? evaluation.freeSpinsAwarded : 0
  const nextTotalSpins = Math.min(MAX_MARATHON_SPINS_PER_BONUS, runtime.totalSpins + retriggerSpins)
  const nextGlobalMult = Math.min(50, round2(runtime.globalMultiplier + (spinWinGc > 0 ? 1 : 0)))
  const nextSticky = Array.from(
    new Set([...runtime.stickyWildReels, ...evaluation.expandedWildReels]),
  ).slice(0, 3)
  const nextSpots = evaluation.multiplierSpots ?? runtime.spots
  const nextOrbMult = evaluation.globalOrbMultiplier ?? runtime.globalOrbMult
  const nextTrail = evaluation.collectorTrail?.trailStep ?? runtime.trailStep
  const nextRoaming = evaluation.roamingWilds ?? runtime.roamingWilds
  const nextJumpingWilds = evaluation.jumpingWilds ?? runtime.jumpingWilds
  const nextUnlockedRows = evaluation.unlockedRows ?? runtime.unlockedRows
  const spinMult = runtime.entry.stakeGc > 0 ? round2(spinWinGc / runtime.entry.stakeGc) : 0
  const nextPeakMult = Math.max(runtime.peakSpinMult, evaluation.effectiveMultiplier, spinMult)
  const nextBestEval =
    !runtime.bestEval || spinWinGc >= runtime.bestEval.totalPayout
      ? { ...evaluation, totalPayout: spinWinGc }
      : runtime.bestEval

  let lastEventNote = `Spin ${nextSpinIndex}/${nextTotalSpins} · Building momentum`
  if (capCheck.hitCap) {
    lastEventNote = `MAX WIN CAP (${template.maxWin}) REACHED!`
  } else if (retriggerSpins > 0) {
    lastEventNote = `Retrigger +${retriggerSpins} FS!${spinWinGc > 0 ? ` · +${formatCredits(spinWinGc)}` : ''}`
  } else if (evaluation.uniqueEvent?.headline) {
    lastEventNote = `${evaluation.uniqueEvent.headline}${spinWinGc > 0 ? ` · +${formatCredits(spinWinGc)}` : ''}`
  } else if (spinMult >= 20) {
    lastEventNote = `Mega Hit +${formatCredits(spinWinGc)} (${formatMultiplier(spinMult)})!`
  } else if (spinWinGc > 0) {
    lastEventNote = `Hit +${formatCredits(spinWinGc)} (${formatMultiplier(spinMult)})`
  }

  const nextRuntime: MarathonBonusRuntime = {
    ...runtime,
    spinIndex: nextSpinIndex,
    totalSpins: nextTotalSpins,
    totalWonGc: nextTotalWonGc,
    globalMultiplier: nextGlobalMult,
    peakSpinMult: nextPeakMult,
    stickyWildReels: nextSticky,
    spots: nextSpots,
    globalOrbMult: nextOrbMult,
    trailStep: nextTrail,
    roamingWilds: nextRoaming,
    jumpingWilds: nextJumpingWilds,
    unlockedRows: nextUnlockedRows,
    bestEval: nextBestEval,
    lastSpinWinGc: spinWinGc,
    lastSpinMult: spinMult,
    lastEventNote,
  }

  return {
    nextRuntime,
    spinWinGc,
    spinMult,
    retriggerSpins,
    finished: capCheck.hitCap || nextSpinIndex >= nextTotalSpins,
  }
}

function settleMarathonBonus(
  runtime: MarathonBonusRuntime,
  huntSessionId: string,
): { wonGc: number; multiplier: number; spinsPlayed: number } | null {
  const currentEntry = bonusHuntStore
    .getState()
    .queuedBonuses.find((b) => b.id === runtime.entry.id)
  if (!currentEntry || currentEntry.status === 'opened') {
    return null
  }

  const wonGc = round2(runtime.totalWonGc)
  const multiplier =
    runtime.entry.stakeGc > 0 ? round2(wonGc / runtime.entry.stakeGc) : 0
  const spinsPlayed = Math.max(1, runtime.spinIndex)

  if (wonGc > 0) {
    walletStore.getState().creditReturn(wonGc, gameSlugForSlot(runtime.entry.slotId), {
      source: 'bonus-hunt-marathon',
      templateId: runtime.templateId,
      entryId: runtime.entry.id,
      multiplier,
      spinsPlayed,
    })
  }

  bonusHuntStore
    .getState()
    .recordMarathonOutcome(huntSessionId, runtime.entry.id, wonGc, multiplier, spinsPlayed)

  if (multiplier >= 20 && wonGc > 0 && runtime.bestEval) {
    bonusHuntStore.getState().recordReplay({
      slotId: runtime.templateId,
      slotTitle: runtime.entry.slotTitle,
      seed:
        runtime.bestEval.fairness.digest ||
        `marathon-${runtime.entry.id}-${spinsPlayed}`,
      stakeGc: runtime.entry.stakeGc,
      totalMult: multiplier,
      totalWinGc: wonGc,
      bonusMode: 'Marathon Theater',
      snapshot: {
        grid: runtime.bestEval.grid,
        reelHeights: runtime.bestEval.reelHeights,
        effectiveMultiplier: runtime.bestEval.effectiveMultiplier,
        waysToWin: runtime.bestEval.waysToWin,
        freeSpinsAwarded: runtime.bestEval.freeSpinsAwarded,
        topTrackerRow: runtime.bestEval.topTrackerRow,
        syncedReels: runtime.bestEval.syncedReels,
      },
    })
  }

  return { wonGc, multiplier, spinsPlayed }
}

function markEntryOpening(entryId: string): void {
  const state = bonusHuntStore.getState()
  const idx = state.queuedBonuses.findIndex((b) => b.id === entryId)
  if (idx === -1 || state.queuedBonuses[idx].status === 'opened') return
  const nextBonuses = state.queuedBonuses.map((b, i) => {
    if (i === idx) return { ...b, status: 'opening' as const }
    if (b.status === 'opening') return { ...b, status: 'queued' as const }
    return b
  })
  bonusHuntStore.setState({
    collectMode: false,
    queuedBonuses: nextBonuses,
    openingIndex: idx,
  })
}

function slotRouteForId(slotId: string): string {
  if (slotId === 'tome-of-life' || slotId === 'tomeoflife') return '/tome-of-life'
  return `/${slotId}`
}

function isKnownSlotId(slotId: string): slotId is SlotTemplateId {
  return Object.prototype.hasOwnProperty.call(slotTemplates, slotId)
}

export function BonusHuntDrawer({
  open,
  onClose,
  currentSlotId,
  onJumpToSlot,
}: BonusHuntDrawerProps) {
  const navigate = useNavigate()

  const collectMode = useBonusHuntStore((s) => s.collectMode)
  const queuedBonuses = useBonusHuntStore((s) => s.queuedBonuses)
  const sessionSpins = useBonusHuntStore((s) => s.sessionSpins)
  const sessionWageredGc = useBonusHuntStore((s) => s.sessionWageredGc)
  const sessionReturnedGc = useBonusHuntStore((s) => s.sessionReturnedGc)
  const sessionPoints = useBonusHuntStore((s) => s.sessionPoints)
  const bestHit = useBonusHuntStore((s) => s.bestHit)
  const replays = useBonusHuntStore((s) => s.replays)
  const setCollectMode = useBonusHuntStore((s) => s.setCollectMode)
  const removeQueuedBonus = useBonusHuntStore((s) => s.removeQueuedBonus)
  const startOpeningHunt = useBonusHuntStore((s) => s.startOpeningHunt)
  const clearHunt = useBonusHuntStore((s) => s.clearHunt)
  const resetSessionTelemetry = useBonusHuntStore((s) => s.resetSessionTelemetry)
  const requestReplay = useBonusHuntStore((s) => s.requestReplay)
  const clearReplays = useBonusHuntStore((s) => s.clearReplays)

  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const summary = useMemo(() => computeHuntSummary(queuedBonuses), [queuedBonuses])
  const telemetry = useMemo(() => computeHuntTelemetry(queuedBonuses), [queuedBonuses])
  const worstBonus = useMemo(() => {
    const opened = queuedBonuses.filter((b) => b.status === 'opened')
    if (opened.length === 0) return null
    let worst = opened[0]
    const multOf = (entry: QueuedBonusEntry) =>
      typeof entry.multiplier === 'number' && Number.isFinite(entry.multiplier)
        ? entry.multiplier
        : entry.stakeGc > 0
          ? round2((entry.winGc ?? 0) / entry.stakeGc)
          : 0
    for (let i = 1; i < opened.length; i += 1) {
      const candidate = opened[i]
      if (
        multOf(candidate) < multOf(worst) ||
        (multOf(candidate) === multOf(worst) && (candidate.winGc ?? 0) < (worst.winGc ?? 0))
      ) {
        worst = candidate
      }
    }
    return worst
  }, [queuedBonuses])
  const breakEvenGauge = useMemo(() => {
    const totalBuyCostGc = telemetry.totalCostGc
    const totalOpenedReturnGc = telemetry.totalWonGc
    const remainingCostGc = round2(Math.max(0, totalBuyCostGc - totalOpenedReturnGc))
    const remainingBonuses = telemetry.remainingCount
    const remainingStakesSum = telemetry.remainingStakeSum
    const avgXNeeded =
      remainingBonuses > 0 && remainingStakesSum > 0
        ? round2(remainingCostGc / remainingStakesSum)
        : 0
    const recoveredPct =
      totalBuyCostGc > 0 ? round2((totalOpenedReturnGc / totalBuyCostGc) * 100) : 0
    const barFillPct = Math.min(100, Math.max(0, recoveredPct))
    const inProfit =
      totalBuyCostGc > 0 &&
      totalOpenedReturnGc >= totalBuyCostGc &&
      telemetry.openedCount > 0
    const profitMultX =
      totalBuyCostGc > 0
        ? round2(Math.max(0, totalOpenedReturnGc - totalBuyCostGc) / totalBuyCostGc)
        : 0
    return {
      totalBuyCostGc,
      totalOpenedReturnGc,
      remainingCostGc,
      remainingBonuses,
      remainingStakesSum,
      avgXNeeded,
      recoveredPct,
      barFillPct,
      inProfit,
      profitMultX,
    }
  }, [telemetry])

  const [activeTab, setActiveTab] = useState<'telemetry' | 'hunt' | 'replays'>(() =>
    summary.queuedCount > 0 || collectMode ? 'hunt' : 'telemetry',
  )
  const [copiedReplayId, setCopiedReplayId] = useState<string | null>(null)
  const [copiedRecap, setCopiedRecap] = useState(false)
  const [savedHuntToVault, setSavedHuntToVault] = useState(false)
  const [curtainReveal, setCurtainReveal] = useState<{
    entry: QueuedBonusEntry
    bonusNumber: number
    totalBonuses: number
    avgXNeeded: number
  } | null>(null)
  const curtainTimerRef = useRef<number | null>(null)
  const [marathon, setMarathon] = useState<MarathonState>(INITIAL_MARATHON_STATE)
  const marathonRef = useRef<MarathonState>(marathon)
  marathonRef.current = marathon

  useEffect(() => {
    setSavedHuntToVault(false)
  }, [queuedBonuses.length, telemetry.openedCount, telemetry.totalWonGc])

  useEffect(() => {
    return () => {
      if (curtainTimerRef.current !== null) {
        window.clearTimeout(curtainTimerRef.current)
        curtainTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!open) {
      if (curtainTimerRef.current !== null) {
        window.clearTimeout(curtainTimerRef.current)
        curtainTimerRef.current = null
      }
      setCurtainReveal(null)
      setMarathon((prev) =>
        prev.phase === 'spinning' || prev.phase === 'between'
          ? { ...prev, paused: true }
          : prev,
      )
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (marathon.phase === 'finale' && (telemetry.totalCount === 0 || telemetry.remainingCount > 0)) {
      setMarathon((prev) => (prev.phase === 'finale' ? { ...prev, phase: 'idle' } : prev))
    }
  }, [marathon.phase, telemetry.totalCount, telemetry.remainingCount])

  // Auto-Open Marathon Theater deterministic timer loop
  useEffect(() => {
    if (!open || marathon.paused) return
    if (marathon.phase !== 'spinning' && marathon.phase !== 'between') return

    const delayMs =
      marathon.phase === 'spinning'
        ? marathon.speed === 3
          ? 110
          : 360
        : marathon.speed === 3
          ? 280
          : 880

    const timer = window.setTimeout(() => {
      const curr = marathonRef.current
      if (curr.paused) return

      if (curr.phase === 'spinning') {
        const runtime = curr.activeRuntime
        const liveEntry = runtime
          ? bonusHuntStore.getState().queuedBonuses.find((b) => b.id === runtime.entry.id)
          : undefined

        if (!runtime || !liveEntry || liveEntry.status === 'opened') {
          const nextUnopened = bonusHuntStore
            .getState()
            .queuedBonuses.find((b) => b.status !== 'opened')
          if (!nextUnopened) {
            const finalTel = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
            setMarathon((prev) => ({
              ...prev,
              phase: finalTel.totalCount > 0 ? 'finale' : 'idle',
              activeRuntime: null,
            }))
          } else {
            markEntryOpening(nextUnopened.id)
            setMarathon((prev) => ({
              ...prev,
              phase: 'spinning',
              activeRuntime: createMarathonRuntime(nextUnopened, prev.completedInRun + 1),
            }))
          }
          return
        }

        const mode = oddsModeStore.getState().mode
        const step = stepMarathonSpin(runtime, mode)

        if (step.retriggerSpins > 0) {
          playSound('slotBonusIntro')
        } else if (step.spinMult >= 15) {
          playSound('slotCoinShower')
        } else if (step.spinWinGc > 0) {
          playSound('slotWinLine')
        } else {
          playSound('reelTick')
        }

        if (!step.finished) {
          setMarathon((prev) => ({
            ...prev,
            activeRuntime: step.nextRuntime,
          }))
          return
        }

        const settled = settleMarathonBonus(step.nextRuntime, curr.huntSessionId)
        const remainingUnopened = bonusHuntStore
          .getState()
          .queuedBonuses.filter((b) => b.status !== 'opened')

        if (remainingUnopened.length > 0) {
          if (settled && settled.multiplier >= 50) {
            playSound('bigwin')
          } else if (settled && settled.wonGc > 0) {
            playSound('win')
          }
          setMarathon((prev) => ({
            ...prev,
            phase: 'between',
            completedInRun: prev.completedInRun + 1,
            activeRuntime: step.nextRuntime,
            lastCompletedSummary: settled
              ? {
                  slotTitle: step.nextRuntime.entry.slotTitle,
                  wonGc: settled.wonGc,
                  multiplier: settled.multiplier,
                  spinsPlayed: settled.spinsPlayed,
                }
              : prev.lastCompletedSummary,
          }))
        } else {
          const finalTel = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
          playSound(finalTel.netProfitGc >= 0 ? 'slotJackpot' : 'win')
          setMarathon((prev) => ({
            ...prev,
            phase: 'finale',
            paused: false,
            completedInRun: prev.completedInRun + 1,
            activeRuntime: null,
            lastCompletedSummary: settled
              ? {
                  slotTitle: step.nextRuntime.entry.slotTitle,
                  wonGc: settled.wonGc,
                  multiplier: settled.multiplier,
                  spinsPlayed: settled.spinsPlayed,
                }
              : prev.lastCompletedSummary,
          }))
        }
        return
      }

      if (curr.phase === 'between') {
        const nextUnopened = bonusHuntStore
          .getState()
          .queuedBonuses.find((b) => b.status !== 'opened')
        if (!nextUnopened) {
          const finalTel = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
          playSound(finalTel.netProfitGc >= 0 ? 'slotJackpot' : 'win')
          setMarathon((prev) => ({
            ...prev,
            phase: finalTel.totalCount > 0 ? 'finale' : 'idle',
            paused: false,
            activeRuntime: null,
          }))
          return
        }
        markEntryOpening(nextUnopened.id)
        playSound('slotStart')
        setMarathon((prev) => ({
          ...prev,
          phase: 'spinning',
          activeRuntime: createMarathonRuntime(nextUnopened, prev.completedInRun + 1),
        }))
      }
    }, delayMs)

    return () => window.clearTimeout(timer)
  }, [open, marathon.phase, marathon.paused, marathon.speed, marathon.activeRuntime, marathon.completedInRun])

  const handleStartMarathon = useCallback(() => {
    const unopened = bonusHuntStore
      .getState()
      .queuedBonuses.filter((b) => b.status !== 'opened')
    if (unopened.length === 0) return

    const first = unopened[0]
    markEntryOpening(first.id)
    playSound('slotBonusIntro')

    setMarathon((prev) => ({
      phase: 'spinning',
      huntSessionId: `marathon-${Date.now().toString(36)}`,
      paused: false,
      speed: prev.speed,
      totalInRun: unopened.length,
      completedInRun: 0,
      activeRuntime: createMarathonRuntime(first, 1),
      lastCompletedSummary: null,
    }))
  }, [])

  const handleToggleMarathonPause = useCallback(() => {
    playSound('click')
    setMarathon((prev) => ({ ...prev, paused: !prev.paused }))
  }, [])

  const handleToggleMarathonSpeed = useCallback(() => {
    playSound('click')
    setMarathon((prev) => ({ ...prev, speed: prev.speed === 1 ? 3 : 1 }))
  }, [])

  const handleInstantFinishAll = useCallback(() => {
    playSound('click')
    const curr = marathonRef.current
    const huntSessionId = curr.huntSessionId || `marathon-${Date.now().toString(36)}`
    const mode = oddsModeStore.getState().mode
    let completed = curr.completedInRun
    let lastSummary = curr.lastCompletedSummary

    // Finish active bonus first if still mid-spin
    if (curr.phase === 'spinning' && curr.activeRuntime) {
      let rt = curr.activeRuntime
      const live = bonusHuntStore.getState().queuedBonuses.find((b) => b.id === rt.entry.id)
      if (live && live.status !== 'opened') {
        let finished = rt.spinIndex >= rt.totalSpins
        while (!finished) {
          const step = stepMarathonSpin(rt, mode)
          rt = step.nextRuntime
          finished = step.finished
        }
        const settled = settleMarathonBonus(rt, huntSessionId)
        if (settled) {
          completed += 1
          lastSummary = {
            slotTitle: rt.entry.slotTitle,
            wonGc: settled.wonGc,
            multiplier: settled.multiplier,
            spinsPlayed: settled.spinsPlayed,
          }
        }
      }
    }

    // Finish every remaining unopened bonus deterministically
    const remaining = bonusHuntStore
      .getState()
      .queuedBonuses.filter((b) => b.status !== 'opened')
    for (const entry of remaining) {
      let rt = createMarathonRuntime(entry, completed + 1)
      let finished = false
      while (!finished) {
        const step = stepMarathonSpin(rt, mode)
        rt = step.nextRuntime
        finished = step.finished
      }
      const settled = settleMarathonBonus(rt, huntSessionId)
      if (settled) {
        completed += 1
        lastSummary = {
          slotTitle: entry.slotTitle,
          wonGc: settled.wonGc,
          multiplier: settled.multiplier,
          spinsPlayed: settled.spinsPlayed,
        }
      }
    }

    const finalTel = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
    playSound(finalTel.netProfitGc >= 0 ? 'slotJackpot' : 'win')

    setMarathon((prev) => ({
      ...prev,
      phase: finalTel.totalCount > 0 ? 'finale' : 'idle',
      huntSessionId,
      paused: false,
      completedInRun: completed,
      activeRuntime: null,
      lastCompletedSummary: lastSummary,
    }))
  }, [])

  const handleCopyHuntRecap = useCallback(() => {
    playSound('click')
    const tel = computeHuntTelemetry(bonusHuntStore.getState().queuedBonuses)
    const mvpLine = tel.bestBonus
      ? `MVP Slot: 🏆 ${tel.bestBonus.slotTitle} · ${(tel.bestBonus.multiplier ?? 0).toFixed(1)}× (${formatCredits(tel.bestBonus.winGc ?? 0)})`
      : 'MVP Slot: —'
    const recapText = [
      '🏆 GamPo Bonus Hunt 2.0 Recap',
      `Bonuses Opened: ${tel.openedCount}/${tel.totalCount}`,
      `Total Cost: ${formatCredits(tel.totalCostGc)}`,
      `Total Won: ${formatCredits(tel.totalWonGc)}`,
      `Net P&L: ${tel.netProfitGc >= 0 ? '+' : ''}${formatCredits(tel.netProfitGc)} (${tel.roiPct >= 0 ? '+' : ''}${tel.roiPct.toFixed(1)}% ROI)`,
      `Realized Avg ×: ${tel.currentAvgMult.toFixed(1)}×`,
      mvpLine,
      '100% Virtual GC',
    ].join('\n')
    try {
      void navigator.clipboard?.writeText(recapText)
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
    setCopiedRecap(true)
    window.setTimeout(() => {
      setCopiedRecap(false)
    }, 2000)
  }, [])

  const handleSaveHuntToFlexVault = useCallback(() => {
    const liveBonuses = bonusHuntStore.getState().queuedBonuses
    const tel = computeHuntTelemetry(liveBonuses)
    if (tel.totalCount === 0 || tel.remainingCount > 0) return

    const best = tel.bestBonus
    const mvpTpl = best
      ? isKnownSlotId(best.slotId)
        ? slotTemplates[best.slotId]
        : getSlotTemplate(normalizeSlotTemplateId(best.slotId))
      : null
    const huntReturnRatio =
      tel.totalCostGc > 0 ? round2(tel.totalWonGc / tel.totalCostGc) : tel.currentAvgMult
    const vaultMult = Math.max(
      0.01,
      best?.multiplier && best.multiplier > 0
        ? best.multiplier
        : huntReturnRatio > 0
          ? huntReturnRatio
          : 1,
    )
    const huntKey = liveBonuses
      .map((b) => b.id)
      .join('-')
      .slice(0, 28)

    const saved = walletStore.getState().saveHitToFlexVault({
      id: `flex-bonus-hunt-${huntKey}-${Math.round(tel.totalWonGc)}`,
      game: best ? gameSlugForSlot(best.slotId) : 'slots',
      gameTitle: best
        ? `Bonus Hunt (${tel.totalCount}) · ${best.slotTitle}`
        : `Bonus Hunt (${tel.totalCount} Bonuses)`,
      multiplier: vaultMult,
      payoutGc: tel.totalWonGc,
      stakeGc: tel.totalCostGc,
      hitContext: `BONUS HUNT 2.0 · ${tel.openedCount}/${tel.totalCount} OPENED · ${tel.roiPct >= 0 ? '+' : ''}${tel.roiPct.toFixed(1)}% ROI`,
      hitSubdetail: best
        ? `Best Hit: ${best.slotTitle} (${(best.multiplier ?? 0).toFixed(2)}×) · Net ${tel.netProfitGc >= 0 ? '+' : ''}${formatCredits(tel.netProfitGc)}`
        : `Return ${formatCredits(tel.totalWonGc)} on ${formatCredits(tel.totalCostGc)} Cost`,
      mascotUrl:
        mvpTpl?.mascotWinAsset ?? '/assets/games/slots/mascots/celestial-princess-win.webp',
    })

    triggerHaptic('bigWin')
    playSound('bigwin')

    if (saved) {
      setSavedHuntToVault(true)
      walletStore.getState().pushToast({
        id: `hunt-vault-${Date.now().toString(36)}`,
        title: 'Saved Hunt to Flex Vault',
        message: `${tel.openedCount} bonuses · ${formatCredits(tel.totalWonGc)} return (${tel.roiPct >= 0 ? '+' : ''}${tel.roiPct.toFixed(1)}% ROI)`,
        tone: tel.netProfitGc >= 0 ? 'success' : 'info',
      })
    }
  }, [])

  const netGc = round2(sessionReturnedGc - sessionWageredGc)
  const realizedRtpPct = sessionWageredGc > 0 ? (sessionReturnedGc / sessionWageredGc) * 100 : 0

  const sparkline = useMemo(() => {
    const width = 340
    const height = 112
    const padX = 10
    const padY = 12
    if (sessionPoints.length === 0) {
      return {
        width,
        height,
        zeroY: height / 2,
        linePath: '',
        areaPath: '',
        lastX: padX,
        lastY: height / 2,
        minVal: 0,
        maxVal: 0,
        positive: true,
      }
    }

    const values = [0, ...sessionPoints.map((p) => p.netGc)]
    const rawMin = Math.min(...values)
    const rawMax = Math.max(...values)
    const span = Math.max(1, rawMax - rawMin)
    const innerW = width - padX * 2
    const innerH = height - padY * 2

    const toX = (idx: number) =>
      values.length <= 1 ? padX + innerW : padX + (idx / (values.length - 1)) * innerW
    const toY = (val: number) => padY + ((rawMax - val) / span) * innerH

    const coords = values.map((val, idx) => ({ x: toX(idx), y: toY(val) }))
    const linePath = coords
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ')
    const zeroY = toY(0)
    const last = coords[coords.length - 1]
    const areaPath = `${linePath} L ${last.x.toFixed(1)} ${zeroY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`

    return {
      width,
      height,
      zeroY,
      linePath,
      areaPath,
      lastX: last.x,
      lastY: last.y,
      minVal: rawMin,
      maxVal: rawMax,
      positive: values[values.length - 1] >= 0,
    }
  }, [sessionPoints])

  if (!open) return null

  const performJumpToEntry = (entry: QueuedBonusEntry) => {
    const state = bonusHuntStore.getState()
    const idx = state.queuedBonuses.findIndex((b) => b.id === entry.id)
    if (idx >= 0 && state.queuedBonuses[idx].status !== 'opened') {
      const nextBonuses = state.queuedBonuses.map((b, i) => {
        if (i === idx) return { ...b, status: 'opening' as const }
        if (b.status === 'opening') return { ...b, status: 'queued' as const }
        return b
      })
      bonusHuntStore.setState({
        collectMode: false,
        queuedBonuses: nextBonuses,
        openingIndex: idx,
      })
    }

    onClose()
    if (isKnownSlotId(entry.slotId) && onJumpToSlot && entry.slotId !== 'tome-of-life' && currentSlotId !== 'tome-of-life') {
      onJumpToSlot(entry.slotId, entry)
      return
    }
    if (isKnownSlotId(entry.slotId) && entry.slotId === currentSlotId && onJumpToSlot) {
      onJumpToSlot(entry.slotId, entry)
      return
    }
    navigate(slotRouteForId(entry.slotId))
  }

  const jumpToEntry = (entry: QueuedBonusEntry) => {
    if (curtainReveal) return
    const liveBonuses = bonusHuntStore.getState().queuedBonuses
    const entryIdx = liveBonuses.findIndex((b) => b.id === entry.id)
    const bonusNumber = entryIdx >= 0 ? entryIdx + 1 : Math.min(liveBonuses.length, telemetry.openedCount + 1)
    const totalBonuses = Math.max(1, liveBonuses.length)
    const liveTel = computeHuntTelemetry(liveBonuses)
    const remCost = round2(Math.max(0, liveTel.totalCostGc - liveTel.totalWonGc))
    const liveAvgX =
      liveTel.remainingCount > 0 && liveTel.remainingStakeSum > 0
        ? round2(remCost / liveTel.remainingStakeSum)
        : 0

    playSound('slotBonusIntro')
    triggerHaptic('teasePulse')
    setCurtainReveal({
      entry,
      bonusNumber,
      totalBonuses,
      avgXNeeded: liveAvgX,
    })

    if (curtainTimerRef.current !== null) {
      window.clearTimeout(curtainTimerRef.current)
    }
    curtainTimerRef.current = window.setTimeout(
      () => {
        curtainTimerRef.current = null
        setCurtainReveal(null)
        performJumpToEntry(entry)
      },
      reducedMotion ? 160 : 550,
    )
  }

  const handleOpenNext = () => {
    if (curtainReveal) return
    const existingOpening = queuedBonuses.find((b) => b.status === 'opening')
    const nextEntry = existingOpening ?? startOpeningHunt()
    if (!nextEntry) return
    jumpToEntry(nextEntry)
  }

  const handleJumpBestHit = () => {
    if (!bestHit) return
    playSound('click')
    onClose()
    if (isKnownSlotId(bestHit.slotId) && onJumpToSlot && bestHit.slotId !== 'tome-of-life' && currentSlotId !== 'tome-of-life') {
      onJumpToSlot(bestHit.slotId)
      return
    }
    navigate(slotRouteForId(bestHit.slotId))
  }

  const handleWatchReplay = (replay: RecordedReplay) => {
    playSound('click')
    requestReplay(replay)
    onClose()
    if (isKnownSlotId(replay.slotId) && replay.slotId === currentSlotId) {
      return
    }
    if (
      isKnownSlotId(replay.slotId) &&
      onJumpToSlot &&
      replay.slotId !== 'tome-of-life' &&
      currentSlotId !== 'tome-of-life'
    ) {
      onJumpToSlot(replay.slotId)
      return
    }
    navigate(slotRouteForId(replay.slotId))
  }

  const handleCopyHitCard = (replay: RecordedReplay) => {
    playSound('click')
    const modeSuffix = replay.bonusMode ? ` [${replay.bonusMode}]` : ''
    const summaryText = [
      `GamPo Hit Card — ${replay.slotTitle}${modeSuffix}`,
      `Multiplier: ${formatMultiplier(replay.totalMult)}`,
      `Win: ${formatCredits(replay.totalWinGc)} (Stake: ${formatCredits(replay.stakeGc)})`,
      `Seed: ${replay.seed} · 100% Virtual GC`,
    ].join('\n')
    try {
      void navigator.clipboard?.writeText(summaryText)
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
    setCopiedReplayId(replay.id)
    setTimeout(() => {
      setCopiedReplayId((curr) => (curr === replay.id ? null : curr))
    }, 2000)
  }

  const bestHitTemplate = bestHit && isKnownSlotId(bestHit.slotId) ? slotTemplates[bestHit.slotId] : null

  return (
    <div
      className="fixed inset-0 z-[75] flex justify-end bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Session telemetry and multi-slot bonus hunt"
      onClick={onClose}
    >
      <aside
        className="relative flex h-full w-full max-w-md flex-col overflow-hidden border-l border-white/12 bg-gradient-to-b from-[#0d121f] via-[#090d17] to-[#060911] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Animated 550ms Velvet-Gold Curtain Reveal Transition */}
        <AnimatePresence>
          {curtainReveal && (
            <motion.div
              key={`curtain-${curtainReveal.entry.id}`}
              role="status"
              aria-live="polite"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/75 backdrop-blur-[2px]"
            >
              {/* Left Velvet-Gold Curtain Drape */}
              <motion.div
                aria-hidden="true"
                initial={{ x: '0%' }}
                animate={{ x: reducedMotion ? '0%' : '-94%' }}
                transition={{ duration: 0.52, ease: [0.22, 1, 0.36, 1] }}
                className="pointer-events-none absolute inset-y-0 left-0 w-1/2 border-r-2 border-amber-300/85 bg-[repeating-linear-gradient(90deg,#3b0717_0px,#5e0c25_18px,#2a0510_34px)] shadow-[12px_0_40px_rgba(0,0,0,0.8)]"
              />
              {/* Right Velvet-Gold Curtain Drape */}
              <motion.div
                aria-hidden="true"
                initial={{ x: '0%' }}
                animate={{ x: reducedMotion ? '0%' : '94%' }}
                transition={{ duration: 0.52, ease: [0.22, 1, 0.36, 1] }}
                className="pointer-events-none absolute inset-y-0 right-0 w-1/2 border-l-2 border-amber-300/85 bg-[repeating-linear-gradient(90deg,#2a0510_0px,#5e0c25_18px,#3b0717_34px)] shadow-[-12px_0_40px_rgba(0,0,0,0.8)]"
              />

              {/* Velvet-Gold Theater Marquee Flash Banner */}
              <motion.div
                initial={reducedMotion ? { opacity: 1 } : { scale: 0.88, opacity: 0, y: 12 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 1.04 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="relative z-10 mx-4 w-full max-w-[360px] rounded-2xl border-2 border-amber-300/90 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.28),transparent_62%),linear-gradient(180deg,#2d0a1a_0%,#12060e_100%)] p-4 text-center shadow-[0_0_48px_rgba(251,191,36,0.45)]"
              >
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/70 bg-amber-400/20 px-3 py-0.5 text-[9.5px] font-black uppercase tracking-[0.22em] text-amber-200">
                  <Sparkles className="h-3 w-3 text-amber-300" />
                  Opening Show · Curtain Up
                </span>
                <p className="mt-2.5 text-xs font-black uppercase tracking-[0.12em] text-amber-300 tabular-nums">
                  BONUS #{curtainReveal.bonusNumber} / {curtainReveal.totalBonuses}
                </p>
                <h3 className="mt-1 truncate text-lg font-black tracking-tight text-white">
                  {curtainReveal.entry.slotTitle.toUpperCase()}
                </h3>
                <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-amber-300/60 bg-black/55 px-3 py-1.5 text-[11px] font-black tracking-wide text-amber-200 tabular-nums">
                  <span>
                    BONUS #{curtainReveal.bonusNumber} / {curtainReveal.totalBonuses} ·{' '}
                    {curtainReveal.entry.slotTitle} · AVG X NEEDED:{' '}
                    {curtainReveal.avgXNeeded.toFixed(2)}×
                  </span>
                </div>
                <p className="mt-2 text-[10.5px] font-semibold text-amber-100/75 tabular-nums">
                  {curtainReveal.entry.freeSpins} Free Spins · Stake{' '}
                  {formatCredits(curtainReveal.entry.stakeGc)}
                </p>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="grid h-9 w-9 place-items-center rounded-xl border border-amber-400/35 bg-amber-400/15 text-amber-300">
              {activeTab === 'hunt' ? (
                <Trophy className="h-4 w-4" />
              ) : activeTab === 'replays' ? (
                <Film className="h-4 w-4" />
              ) : (
                <Activity className="h-4 w-4" />
              )}
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-300/90">
                Cinema Command
              </p>
              <h2 className="text-base font-black text-white">Session, Hunt &amp; Replays</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close session and bonus hunt drawer"
            className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/5 text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-3 gap-1.5 border-b border-white/10 bg-black/25 p-2.5">
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setActiveTab('telemetry')
            }}
            className={`flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-extrabold transition ${
              activeTab === 'telemetry'
                ? 'border border-emerald-400/45 bg-emerald-500/15 text-emerald-200 shadow-inner'
                : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" />
            <span>Telemetry</span>
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setActiveTab('hunt')
            }}
            className={`flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-extrabold transition ${
              activeTab === 'hunt'
                ? 'border border-amber-400/45 bg-amber-500/15 text-amber-200 shadow-inner'
                : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Trophy className="h-3.5 w-3.5 shrink-0" />
            <span>Hunt</span>
            {summary.queuedCount > 0 && (
              <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[9.5px] font-black text-slate-950 tabular-nums">
                {summary.queuedCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setActiveTab('replays')
            }}
            className={`flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-extrabold transition ${
              activeTab === 'replays'
                ? 'border border-violet-400/50 bg-violet-500/18 text-violet-200 shadow-inner'
                : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Film className="h-3.5 w-3.5 shrink-0" />
            <span>Replay Hall</span>
            {replays.length > 0 && (
              <span className="rounded-full bg-violet-400 px-1.5 py-0.5 text-[9.5px] font-black text-slate-950 tabular-nums">
                {replays.length}
              </span>
            )}
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 sm:p-4">
          {activeTab === 'telemetry' ? (
            <div className="space-y-4">
              {/* Primary KPI Grid */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Session RTP
                  </p>
                  <p className="mt-1 text-lg font-black text-emerald-300 tabular-nums">
                    {realizedRtpPct.toFixed(1)}%
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Total Spins
                  </p>
                  <p className="mt-1 text-lg font-black text-white tabular-nums">
                    {sessionSpins.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Net P/L
                  </p>
                  <p
                    className={`mt-1 truncate text-base font-black tabular-nums ${
                      netGc >= 0 ? 'text-emerald-300' : 'text-rose-400'
                    }`}
                  >
                    {netGc >= 0 ? '+' : ''}
                    {formatCredits(netGc)}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-white/8 bg-black/30 px-3.5 py-2 text-[11px] text-slate-300 tabular-nums">
                <span>
                  Wagered: <strong className="text-white">{formatCredits(sessionWageredGc)}</strong>
                </span>
                <span>
                  Returned: <strong className="text-emerald-300">{formatCredits(sessionReturnedGc)}</strong>
                </span>
              </div>

              {/* Live Profit Sparkline Graph */}
              <div className="rounded-2xl border border-white/10 bg-[#070b14] p-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">
                    Live Profit Curve (Last 120 Spins)
                  </p>
                  <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                    {sessionPoints.length} pts
                  </span>
                </div>

                {sessionPoints.length === 0 ? (
                  <div className="grid h-28 place-items-center rounded-xl border border-dashed border-white/10 text-center text-xs text-slate-400">
                    Spin any slot to plot your live GC net curve.
                  </div>
                ) : (
                  <div>
                    <svg
                      viewBox={`0 0 ${sparkline.width} ${sparkline.height}`}
                      className="h-28 w-full overflow-visible"
                      role="img"
                      aria-label="Live session net profit sparkline"
                    >
                      <defs>
                        <linearGradient id="bh-spark-fill-pos" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10b981" stopOpacity="0.34" />
                          <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
                        </linearGradient>
                        <linearGradient id="bh-spark-fill-neg" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.32" />
                          <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.02" />
                        </linearGradient>
                      </defs>

                      <line
                        x1={8}
                        y1={sparkline.zeroY}
                        x2={sparkline.width - 8}
                        y2={sparkline.zeroY}
                        stroke="rgba(148,163,184,0.28)"
                        strokeWidth={1}
                        strokeDasharray="4 4"
                      />

                      <path
                        d={sparkline.areaPath}
                        fill={sparkline.positive ? 'url(#bh-spark-fill-pos)' : 'url(#bh-spark-fill-neg)'}
                      />
                      <path
                        d={sparkline.linePath}
                        fill="none"
                        stroke={sparkline.positive ? '#34d399' : '#fb7185'}
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle
                        cx={sparkline.lastX}
                        cy={sparkline.lastY}
                        r={4}
                        fill={sparkline.positive ? '#34d399' : '#fb7185'}
                        stroke="#070b14"
                        strokeWidth={2}
                      />
                    </svg>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
                      <span>Peak: {formatCredits(sparkline.maxVal)}</span>
                      <span>Low: {formatCredits(sparkline.minVal)}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Best Hit Replay Card */}
              <div className="rounded-2xl border border-amber-400/30 bg-gradient-to-br from-amber-500/12 via-[#0d1220] to-[#080c15] p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    Best Hit Replay Card
                  </span>
                  {bestHit && (
                    <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-black text-slate-950 tabular-nums">
                      {formatMultiplier(bestHit.multiplier)}
                    </span>
                  )}
                </div>

                {bestHit ? (
                  <div className="mt-3 flex items-center gap-3">
                    {bestHitTemplate?.cover && (
                      <img
                        src={bestHitTemplate.cover}
                        alt={bestHit.slotTitle}
                        className="h-16 w-12 shrink-0 rounded-lg object-cover ring-1 ring-amber-300/40"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-black text-white">{bestHit.slotTitle}</p>
                      <p className="mt-0.5 text-lg font-black text-emerald-300 tabular-nums">
                        {formatCredits(bestHit.winGc)}
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        Stake: {formatCredits(bestHit.stakeGc)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleJumpBestHit}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-amber-300/40 bg-amber-400/15 px-3 py-2 text-xs font-extrabold text-amber-200 transition hover:bg-amber-400/25"
                    >
                      Play
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <p className="mt-2.5 text-xs text-slate-400">
                    Land a winning spin on any slot to record your session best hit card.
                  </p>
                )}
              </div>

              {sessionSpins > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    resetSessionTelemetry()
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Session Telemetry
                </button>
              )}
            </div>
          ) : activeTab === 'hunt' ? (
            (() => {
              const {
                totalBuyCostGc,
                totalOpenedReturnGc,
                remainingCostGc,
                remainingBonuses,
                remainingStakesSum,
                avgXNeeded,
                recoveredPct,
                barFillPct,
                inProfit,
                profitMultX,
              } = breakEvenGauge
              const isInProfit = inProfit
              const marathonActive =
                marathon.phase === 'spinning' || marathon.phase === 'between'
              const showGrandFinale =
                !marathonActive &&
                telemetry.totalCount > 0 &&
                telemetry.remainingCount === 0
              const activeRuntime = marathon.activeRuntime
              const activeTemplate = activeRuntime
                ? getSlotTemplate(activeRuntime.templateId)
                : null
              const liveBonusMult =
                activeRuntime && activeRuntime.entry.stakeGc > 0
                  ? round2(activeRuntime.totalWonGc / activeRuntime.entry.stakeGc)
                  : 0
              const spinProgressPct =
                activeRuntime && activeRuntime.totalSpins > 0
                  ? Math.min(100, (activeRuntime.spinIndex / activeRuntime.totalSpins) * 100)
                  : 0
              const mvpTemplate =
                telemetry.bestBonus && isKnownSlotId(telemetry.bestBonus.slotId)
                  ? slotTemplates[telemetry.bestBonus.slotId]
                  : telemetry.bestBonus
                    ? getSlotTemplate(normalizeSlotTemplateId(telemetry.bestBonus.slotId))
                    : null

              return (
                <div className="space-y-3.5">
                  {/* Live Break-Even Multiplier Gauge (Avg X Needed + % Recovered Glow Meter) */}
                  {telemetry.totalCount > 0 && (
                    <div
                      className={`rounded-2xl border p-3.5 shadow-xl transition ${
                        isInProfit
                          ? 'border-emerald-400/55 bg-gradient-to-br from-emerald-500/16 via-[#0d1826] to-[#080d17] shadow-[0_0_26px_rgba(16,185,129,0.2)]'
                          : 'border-amber-400/30 bg-gradient-to-br from-[#161a2e] via-[#0c1120] to-[#080c16]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
                          <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                          Break-Even Gauge
                        </span>

                        {/* Crisp AVG X NEEDED Live Telemetry Badge */}
                        <span
                          aria-label={`Average multiplier needed: ${avgXNeeded.toFixed(2)}x`}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black tracking-wide tabular-nums ${
                            isInProfit
                              ? 'border-emerald-300/70 bg-emerald-400/20 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.45)]'
                              : 'border-amber-300/65 bg-amber-400/18 text-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.3)]'
                          }`}
                        >
                          {isInProfit ? (
                            <>IN PROFIT! +{profitMultX.toFixed(2)}×</>
                          ) : (
                            <>AVG X NEEDED: {avgXNeeded.toFixed(2)}×</>
                          )}
                        </span>
                      </div>

                      <div className="mt-2.5 grid grid-cols-2 gap-2">
                        <div
                          className={`min-w-0 rounded-xl border p-2.5 ${
                            isInProfit
                              ? 'border-emerald-400/45 bg-emerald-500/12'
                              : 'border-amber-400/30 bg-black/35'
                          }`}
                        >
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            AVG X NEEDED
                          </p>
                          {isInProfit ? (
                            <p className="mt-0.5 truncate text-base font-black text-emerald-300 tabular-nums">
                              IN PROFIT! +{profitMultX.toFixed(2)}×
                            </p>
                          ) : remainingBonuses > 0 ? (
                            <p className="mt-0.5 truncate text-base font-black text-amber-300 tabular-nums">
                              {avgXNeeded.toFixed(2)}×
                            </p>
                          ) : (
                            <p className="mt-0.5 truncate text-base font-black text-rose-400 tabular-nums">
                              0.00× · ENDED
                            </p>
                          )}
                          <p className="mt-0.5 truncate text-[10px] text-slate-400 tabular-nums">
                            {isInProfit
                              ? `Net +${formatCredits(telemetry.netProfitGc)} · 0× left`
                              : remainingBonuses > 0
                                ? `${remainingBonuses} left · ${formatCredits(remainingCostGc)} to go`
                                : `Short ${formatCredits(remainingCostGc)}`}
                          </p>
                        </div>

                        <div className="min-w-0 rounded-xl border border-white/10 bg-black/35 p-2.5">
                          <div className="flex items-center justify-between gap-1">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Realized Avg ×
                            </p>
                            <span
                              className={`text-[9.5px] font-black tabular-nums ${
                                telemetry.openedCount === 0
                                  ? 'text-slate-400'
                                  : telemetry.roiPct >= 0
                                    ? 'text-emerald-300'
                                    : 'text-rose-400'
                              }`}
                            >
                              {telemetry.roiPct >= 0 && telemetry.openedCount > 0 ? '+' : ''}
                              {telemetry.roiPct.toFixed(1)}%
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-base font-black text-white tabular-nums">
                            {telemetry.openedCount > 0
                              ? `${telemetry.currentAvgMult.toFixed(2)}×`
                              : '—'}
                          </p>
                          <p className="mt-0.5 truncate text-[10px] text-slate-400 tabular-nums">
                            {remainingBonuses > 0
                              ? `Stakes left ${formatCredits(remainingStakesSum)}`
                              : `Est. ${formatCredits(telemetry.projectedFinalGc)}`}
                          </p>
                        </div>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] tabular-nums">
                        <span className="truncate text-slate-300">
                          Return{' '}
                          <strong className="text-emerald-300">
                            {formatCredits(totalOpenedReturnGc)}
                          </strong>{' '}
                          <span className="text-slate-500">/</span>{' '}
                          <strong className="text-white">
                            {formatCredits(totalBuyCostGc)}
                          </strong>
                        </span>
                        <span
                          className={`shrink-0 font-black ${
                            telemetry.netProfitGc >= 0 ? 'text-emerald-300' : 'text-rose-400'
                          }`}
                        >
                          {telemetry.netProfitGc >= 0 ? '+' : ''}
                          {formatCredits(telemetry.netProfitGc)}
                        </span>
                      </div>

                      {/* Glowing Amber -> Emerald Recovery Progress Meter */}
                      <div className="mt-2">
                        <div
                          className="h-3 w-full overflow-hidden rounded-full border border-white/10 bg-black/50 p-0.5"
                          role="progressbar"
                          aria-label="Bonus hunt recovery progress"
                          aria-valuenow={Math.round(barFillPct)}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className={`h-full rounded-full transition-all duration-500 ease-out ${
                              isInProfit
                                ? 'bg-gradient-to-r from-emerald-500 via-emerald-300 to-teal-200 shadow-[0_0_16px_rgba(16,185,129,0.85)]'
                                : 'bg-gradient-to-r from-amber-600 via-amber-400 to-yellow-300 shadow-[0_0_14px_rgba(251,191,36,0.65)]'
                            }`}
                            style={{ width: `${barFillPct}%` }}
                          />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] font-bold tabular-nums">
                          <span className="text-slate-400">
                            Opened {telemetry.openedCount}/{telemetry.totalCount}
                          </span>
                          <span
                            className={
                              isInProfit ? 'font-black text-emerald-300' : 'text-amber-300'
                            }
                          >
                            {isInProfit
                              ? `IN PROFIT! +${profitMultX.toFixed(2)}× (${recoveredPct.toFixed(1)}%)`
                              : `${recoveredPct.toFixed(1)}% Recovered`}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Auto-Open Marathon Theater Stage Card */}
                  {marathonActive && activeRuntime && (
                    <div className="rounded-2xl border border-amber-400/55 bg-gradient-to-br from-[#1b1530] via-[#10162b] to-[#080c16] p-3.5 shadow-[0_0_32px_rgba(251,191,36,0.2)]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              marathon.paused
                                ? 'bg-slate-400'
                                : 'animate-pulse bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                            }`}
                          />
                          <span className="truncate text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
                            Opening Theater
                          </span>
                          <span className="shrink-0 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                            {Math.min(
                              marathon.totalInRun,
                              marathon.completedInRun + (marathon.phase === 'between' ? 0 : 1),
                            )}
                            /{marathon.totalInRun}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleToggleMarathonSpeed}
                            aria-label={`Switch marathon speed (currently ${marathon.speed}x)`}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black transition ${
                              marathon.speed === 3
                                ? 'border-amber-300/60 bg-amber-400/25 text-amber-200'
                                : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                            }`}
                          >
                            <Zap className="h-3 w-3" />
                            {marathon.speed}×
                          </button>
                          <button
                            type="button"
                            onClick={handleToggleMarathonPause}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[10px] font-black text-slate-100 transition hover:bg-white/12"
                          >
                            {marathon.paused ? (
                              <>
                                <Play className="h-3 w-3 fill-current text-emerald-300" />
                                Resume
                              </>
                            ) : (
                              <>
                                <Pause className="h-3 w-3 text-amber-300" />
                                Pause
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Active Slot Header */}
                      <div className="mt-3 flex items-center gap-3">
                        <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded-xl bg-slate-900 ring-2 ring-amber-400/60 shadow-lg">
                          {activeTemplate?.cover ? (
                            <img
                              src={activeTemplate.cover}
                              alt={activeRuntime.entry.slotTitle}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="grid h-full w-full place-items-center text-[10px] font-black text-amber-300">
                              FS
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-sm font-black text-white">
                              {activeRuntime.entry.slotTitle}
                            </p>
                            <span className="shrink-0 rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                              Spin {activeRuntime.spinIndex}/{activeRuntime.totalSpins}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-slate-400 tabular-nums">
                            Stake {formatCredits(activeRuntime.entry.stakeGc)} ·{' '}
                            {activeTemplate?.mechanicShortBadge ?? activeTemplate?.mechanicLabel ?? 'Bonus'}
                          </p>
                          {/* Spin Progress Track */}
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 transition-all duration-200"
                              style={{ width: `${spinProgressPct}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Opening Theater Live Telemetry Strip (Start Cost · Remaining · Running Total · Break-Even Avg x · Current ROI % · Best/Worst Hit) */}
                      <div
                        data-testid="opening-theater-telemetry"
                        className="mt-2.5 grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-black/40 p-2 text-[10px] tabular-nums"
                      >
                        <div className="min-w-0">
                          <p className="font-bold uppercase tracking-wider text-slate-400">Start Cost</p>
                          <p className="truncate font-black text-white">{formatCredits(totalBuyCostGc)}</p>
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold uppercase tracking-wider text-slate-400">Remaining</p>
                          <p className="truncate font-black text-amber-200">
                            {remainingBonuses}/{telemetry.totalCount}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold uppercase tracking-wider text-slate-400">Running Total</p>
                          <p className="truncate font-black text-emerald-300">
                            {formatCredits(round2(totalOpenedReturnGc + activeRuntime.totalWonGc))}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold uppercase tracking-wider text-slate-400">Break-Even</p>
                          <p className="truncate font-black text-amber-300">
                            {isInProfit ? 'IN PROFIT' : `${avgXNeeded.toFixed(2)}×`}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold uppercase tracking-wider text-slate-400">Current ROI</p>
                          <p
                            className={`truncate font-black ${
                              telemetry.roiPct >= 0 ? 'text-emerald-300' : 'text-rose-400'
                            }`}
                          >
                            {telemetry.roiPct >= 0 ? '+' : ''}
                            {telemetry.roiPct.toFixed(1)}%
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold uppercase tracking-wider text-slate-400">Best / Worst</p>
                          <p className="truncate font-black text-slate-100">
                            {telemetry.bestBonus
                              ? `${(telemetry.bestBonus.multiplier ?? 0).toFixed(1)}×`
                              : '—'}{' '}
                            /{' '}
                            {worstBonus
                              ? `${(worstBonus.multiplier ?? 0).toFixed(1)}×`
                              : '—'}
                          </p>
                        </div>
                      </div>

                      {/* Live Escalating Multiplier & Virtual GC Win Counters */}
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <div className="min-w-0 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-2.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-200/80">
                            Live Bonus Win
                          </p>
                          <p className="mt-0.5 truncate text-lg font-black text-emerald-300 tabular-nums">
                            {formatCredits(activeRuntime.totalWonGc)}
                          </p>
                        </div>
                        <div className="min-w-0 rounded-xl border border-amber-400/30 bg-amber-500/10 p-2.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-200/80">
                            Live Mult · {activeRuntime.globalMultiplier}× Ladder
                          </p>
                          <p className="mt-0.5 truncate text-lg font-black text-amber-300 tabular-nums">
                            {formatMultiplier(liveBonusMult)}
                          </p>
                        </div>
                      </div>

                      {/* Live Event Ticker */}
                      <div className="mt-2.5 rounded-xl border border-white/10 bg-black/35 px-3 py-1.5 text-[11px] font-bold text-slate-200">
                        <p className="truncate tabular-nums">
                          {marathon.phase === 'between' && marathon.lastCompletedSummary
                            ? `Settled ${marathon.lastCompletedSummary.slotTitle}: +${formatCredits(marathon.lastCompletedSummary.wonGc)} (${formatMultiplier(marathon.lastCompletedSummary.multiplier)}) · Next bonus loading…`
                            : activeRuntime.lastEventNote}
                        </p>
                      </div>

                      {/* Queue Progress Pips */}
                      {queuedBonuses.length > 1 && (
                        <div className="mt-2.5 flex items-center gap-1" aria-hidden="true">
                          {queuedBonuses.map((entry) => (
                            <span
                              key={entry.id}
                              className={`h-1.5 flex-1 rounded-full transition-all ${
                                entry.id === activeRuntime.entry.id
                                  ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]'
                                  : entry.status === 'opened'
                                    ? 'bg-emerald-400/85'
                                    : 'bg-white/15'
                              }`}
                            />
                          ))}
                        </div>
                      )}

                      {/* Instant Finish All Button */}
                      <button
                        type="button"
                        onClick={handleInstantFinishAll}
                        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300/45 bg-amber-400/15 px-3 py-2 text-xs font-black text-amber-200 transition hover:bg-amber-400/25 active:scale-[0.99]"
                      >
                        <FastForward className="h-3.5 w-3.5" />
                        Instant Finish All
                      </button>
                    </div>
                  )}

                  {/* Final Hunt Summary Scorecard */}
                  {showGrandFinale && (
                    <div
                      className={`rounded-2xl border p-4 shadow-2xl ${
                        telemetry.netProfitGc >= 0
                          ? 'border-emerald-400/55 bg-gradient-to-br from-emerald-500/18 via-[#101a28] to-[#080d17] shadow-[0_0_34px_rgba(16,185,129,0.22)]'
                          : 'border-violet-400/45 bg-gradient-to-br from-violet-500/16 via-[#12162a] to-[#080c16] shadow-[0_0_28px_rgba(139,92,246,0.18)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300">
                          <Crown className="h-3.5 w-3.5 shrink-0" />
                          Final Hunt Summary Scorecard
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                            telemetry.netProfitGc >= 0
                              ? 'bg-emerald-400 text-slate-950'
                              : 'bg-violet-400/25 text-violet-200'
                          }`}
                        >
                          {telemetry.netProfitGc >= 0
                            ? `IN PROFIT! +${profitMultX.toFixed(2)}×`
                            : 'Complete'}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <div className="min-w-0 rounded-xl border border-white/10 bg-black/35 p-2.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Total Cost
                          </p>
                          <p className="mt-0.5 truncate text-sm font-black text-white tabular-nums">
                            {formatCredits(totalBuyCostGc)}
                          </p>
                        </div>
                        <div className="min-w-0 rounded-xl border border-white/10 bg-black/35 p-2.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Total Return
                          </p>
                          <p className="mt-0.5 truncate text-sm font-black text-emerald-300 tabular-nums">
                            {formatCredits(totalOpenedReturnGc)}
                          </p>
                        </div>
                        <div className="min-w-0 rounded-xl border border-white/10 bg-black/35 p-2.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Net Profit / Loss
                          </p>
                          <p
                            className={`mt-0.5 truncate text-sm font-black tabular-nums ${
                              telemetry.netProfitGc >= 0 ? 'text-emerald-300' : 'text-rose-400'
                            }`}
                          >
                            {telemetry.netProfitGc >= 0 ? '+' : ''}
                            {formatCredits(telemetry.netProfitGc)}
                          </p>
                        </div>
                        <div className="min-w-0 rounded-xl border border-white/10 bg-black/35 p-2.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            ROI %
                          </p>
                          <p
                            className={`mt-0.5 truncate text-sm font-black tabular-nums ${
                              telemetry.roiPct >= 0 ? 'text-emerald-300' : 'text-rose-400'
                            }`}
                          >
                            {telemetry.roiPct >= 0 ? '+' : ''}
                            {telemetry.roiPct.toFixed(1)}%
                          </p>
                        </div>
                      </div>

                      {(telemetry.bestBonus || worstBonus) && (
                        <div className="mt-3 grid grid-cols-1 gap-2">
                          {telemetry.bestBonus && (
                            <div className="flex items-center gap-2.5 rounded-xl border border-amber-400/35 bg-amber-400/10 p-2.5">
                              {mvpTemplate?.cover && (
                                <img
                                  src={mvpTemplate.cover}
                                  alt={telemetry.bestBonus.slotTitle}
                                  className="h-11 w-9 shrink-0 rounded-lg object-cover ring-1 ring-amber-300/50"
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-[9.5px] font-black uppercase tracking-wider text-amber-300">
                                  Best Hit · MVP
                                </p>
                                <p className="truncate text-xs font-black text-white tabular-nums">
                                  🏆 {telemetry.bestBonus.slotTitle} ·{' '}
                                  {(telemetry.bestBonus.multiplier ?? 0).toFixed(2)}×
                                </p>
                                <p className="truncate text-[11px] font-bold text-emerald-300 tabular-nums">
                                  {formatCredits(telemetry.bestBonus.winGc ?? 0)} returned
                                </p>
                              </div>
                            </div>
                          )}
                          {worstBonus && worstBonus.id !== telemetry.bestBonus?.id && (
                            <div className="flex items-center justify-between gap-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2">
                              <div className="min-w-0 flex-1">
                                <p className="text-[9.5px] font-black uppercase tracking-wider text-rose-300">
                                  Worst Hit · Coldest Bonus
                                </p>
                                <p className="truncate text-xs font-black text-white tabular-nums">
                                  {worstBonus.slotTitle} · {(worstBonus.multiplier ?? 0).toFixed(2)}×
                                </p>
                              </div>
                              <p className="shrink-0 text-[11px] font-bold text-rose-300 tabular-nums">
                                {formatCredits(worstBonus.winGc ?? 0)}
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="mt-3 grid grid-cols-1 gap-2">
                        <button
                          type="button"
                          onClick={handleSaveHuntToFlexVault}
                          disabled={savedHuntToVault}
                          className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-black transition active:scale-[0.99] ${
                            savedHuntToVault
                              ? 'border border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                              : 'bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 text-slate-950 shadow-[0_0_24px_rgba(251,191,36,0.38)] hover:brightness-110'
                          }`}
                        >
                          {savedHuntToVault ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-300" />
                              Saved Hunt to Flex Vault ✓
                            </>
                          ) : (
                            <>
                              <Award className="h-3.5 w-3.5" />
                              Save Hunt to Flex Vault
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={handleCopyHuntRecap}
                          className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-black transition ${
                            copiedRecap
                              ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                              : 'border-white/15 bg-white/8 text-white hover:border-amber-300/50 hover:bg-white/14'
                          }`}
                        >
                          {copiedRecap ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-300" />
                              Copied Recap!
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy Recap
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Auto-Open Marathon CTA + Open Next Bonus Curtain CTA */}
                  {telemetry.remainingCount > 0 && !marathonActive && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={Boolean(curtainReveal)}
                        onClick={handleOpenNext}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 px-4 py-3 text-sm font-black text-slate-950 shadow-[0_0_28px_rgba(251,191,36,0.35)] transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
                      >
                        <ArrowUpRight className="h-4 w-4 shrink-0" />
                        <span className="truncate">
                          Open Next Bonus
                          {telemetry.remainingCount > 1
                            ? ` (${telemetry.remainingCount} left)`
                            : ''}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(curtainReveal)}
                        onClick={handleStartMarathon}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300/35 bg-amber-400/10 px-3 py-2 text-xs font-extrabold text-amber-200 transition hover:bg-amber-400/20 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5 fill-current shrink-0" />
                        <span className="truncate">
                          Launch Opening Theater ({telemetry.remainingCount}{' '}
                          {telemetry.remainingCount === 1 ? 'Bonus' : 'Bonuses'})
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Bonus Collect Mode Toggle */}
                  <div
                    className={`rounded-2xl border p-3.5 transition ${
                      collectMode
                        ? 'border-amber-400/55 bg-amber-500/12 shadow-[0_0_24px_rgba(251,191,36,0.12)]'
                        : 'border-white/10 bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <BookmarkCheck
                            className={`h-4 w-4 shrink-0 ${collectMode ? 'text-amber-300' : 'text-slate-400'}`}
                          />
                          <span className="text-sm font-black text-white">Bonus Collect Mode</span>
                        </div>
                        <p className="mt-1 text-[11px] leading-4 text-slate-300">
                          Bank triggered Free Spins across all 31 bespoke slots into your hunt queue, then open them back-to-back in Opening Theater.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={collectMode}
                        aria-label="Toggle Bonus Collect Mode"
                        onClick={() => {
                          playSound('click')
                          setCollectMode(!collectMode)
                        }}
                        className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition ${
                          collectMode ? 'bg-amber-400' : 'bg-slate-700'
                        }`}
                      >
                        <span
                          className={`block h-5 w-5 rounded-full bg-white shadow transition ${
                            collectMode ? 'translate-x-5' : ''
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Collected Bonuses List */}
                  {queuedBonuses.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-white/12 bg-black/25 p-6 text-center">
                      <Flame className="mx-auto h-7 w-7 text-amber-400/70" />
                      <p className="mt-2 text-sm font-bold text-white">No Bonuses Banked Yet</p>
                      <p className="mt-1 text-xs leading-5 text-slate-400">
                        Enable <strong className="text-amber-300">Bonus Collect Mode</strong> and hit Free Spins on any slot to stack your Multi-Slot Bonus Hunt.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {queuedBonuses.map((entry, idx) => {
                        const tpl = isKnownSlotId(entry.slotId)
                          ? slotTemplates[entry.slotId]
                          : getSlotTemplate(normalizeSlotTemplateId(entry.slotId))
                        const isOpened = entry.status === 'opened'
                        const isOpening = entry.status === 'opening'
                        const isMvp =
                          isOpened &&
                          telemetry.bestBonus !== null &&
                          telemetry.bestBonus.id === entry.id
                        return (
                          <div
                            key={entry.id}
                            className={`flex items-center gap-3 rounded-xl border p-2.5 transition ${
                              isOpening
                                ? 'border-amber-400/70 bg-amber-500/15'
                                : isMvp
                                  ? 'border-amber-300/45 bg-amber-400/[0.08]'
                                  : isOpened
                                    ? 'border-emerald-400/25 bg-emerald-500/[0.06]'
                                    : 'border-white/10 bg-white/[0.03] hover:border-amber-300/40 hover:bg-white/[0.06]'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={isOpened || marathonActive}
                              onClick={() => jumpToEntry(entry)}
                              className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
                            >
                              <div className="relative h-12 w-10 shrink-0 overflow-hidden rounded-lg bg-slate-900 ring-1 ring-white/15">
                                {tpl?.cover ? (
                                  <img
                                    src={tpl.cover}
                                    alt={entry.slotTitle}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="grid h-full w-full place-items-center text-[10px] font-black text-slate-400">
                                    #{idx + 1}
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-extrabold text-white">
                                    {entry.slotTitle}
                                  </span>
                                  {isMvp && (
                                    <span className="shrink-0 rounded bg-amber-400 px-1.5 py-0.5 text-[9px] font-black text-slate-950">
                                      🏆 MVP
                                    </span>
                                  )}
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                                      isOpening
                                        ? 'bg-amber-400 text-slate-950'
                                        : isOpened
                                          ? 'bg-emerald-400/20 text-emerald-300'
                                          : 'bg-white/10 text-slate-300'
                                    }`}
                                  >
                                    {entry.status}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-[11px] text-slate-400 tabular-nums">
                                  {entry.freeSpins} FS · {entry.globalMultiplier}× · Stake{' '}
                                  {formatCredits(entry.stakeGc)}
                                </p>
                                {isOpened ? (
                                  <p className="mt-0.5 truncate text-[11px] font-bold text-emerald-300 tabular-nums">
                                    Won {formatCredits(entry.winGc ?? 0)} ({formatMultiplier(entry.multiplier ?? 0)})
                                    {entry.spinsPlayed ? ` · ${entry.spinsPlayed} spins` : ''}
                                  </p>
                                ) : (
                                  <p className="mt-0.5 truncate text-[10px] text-amber-200/80 tabular-nums">
                                    Cost {formatCredits(entry.triggerCostGc)} · Click to jump &amp; open
                                  </p>
                                )}
                              </div>
                            </button>

                            {!isOpened && !marathonActive && (
                              <button
                                type="button"
                                onClick={() => {
                                  playSound('click')
                                  removeQueuedBonus(entry.id)
                                }}
                                aria-label={`Remove ${entry.slotTitle} bonus from hunt`}
                                className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {queuedBonuses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setMarathon(INITIAL_MARATHON_STATE)
                        clearHunt()
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-semibold text-slate-400 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear Bonus Hunt
                    </button>
                  )}
                </div>
              )
            })()
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl border border-violet-400/35 bg-gradient-to-br from-violet-500/14 via-[#0d1220] to-[#080c15] p-3.5">
                <div className="flex items-center gap-2">
                  <Film className="h-4 w-4 text-violet-300" />
                  <h3 className="text-sm font-black text-white">Deterministic Replay Hall</h3>
                </div>
                <p className="mt-1 text-[11px] leading-4 text-slate-300">
                  Every hit ≥ 20× is automatically archived locally (up to 30 hits). Watch any hit live on the slot cabinet with zero GC deducted.
                </p>
              </div>

              {replays.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/12 bg-black/25 p-6 text-center">
                  <Sparkles className="mx-auto h-7 w-7 text-violet-400/70" />
                  <p className="mt-2 text-sm font-bold text-white">No Replays Recorded Yet</p>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    Hit <strong className="text-violet-300">20× or higher</strong> on any slot spin or bonus round to unlock instant Replay Theater playback.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {replays.map((replay) => {
                    const tpl = isKnownSlotId(replay.slotId) ? slotTemplates[replay.slotId] : null
                    const isCopied = copiedReplayId === replay.id
                    return (
                      <div
                        key={replay.id}
                        className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 transition hover:border-violet-400/40"
                      >
                        <div className="flex items-center gap-3">
                          <div className="relative h-14 w-11 shrink-0 overflow-hidden rounded-lg bg-slate-900 ring-1 ring-white/15">
                            {tpl?.cover ? (
                              <img
                                src={tpl.cover}
                                alt={replay.slotTitle}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="grid h-full w-full place-items-center text-[10px] font-black text-violet-300">
                                20×+
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-black text-white">
                                {replay.slotTitle}
                              </span>
                              <span className="shrink-0 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-black text-slate-950 tabular-nums">
                                {formatMultiplier(replay.totalMult)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-sm font-black text-emerald-300 tabular-nums">
                              {formatCredits(replay.totalWinGc)}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400 tabular-nums">
                              <span>Stake {formatCredits(replay.stakeGc)}</span>
                              {replay.bonusMode && (
                                <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-bold text-violet-200">
                                  {replay.bonusMode}
                                </span>
                              )}
                              <span className="truncate text-slate-500">
                                #{replay.seed.slice(0, 8)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="mt-2.5 grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleWatchReplay(replay)}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-3 py-1.5 text-[11px] font-black text-white shadow-md transition hover:brightness-110"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            Watch Replay
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyHitCard(replay)}
                            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-extrabold transition ${
                              isCopied
                                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                                : 'border-white/15 bg-white/[0.05] text-slate-200 hover:border-white/30 hover:bg-white/10'
                            }`}
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-300" />
                                Copied!
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy Hit Card
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {replays.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    clearReplays()
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-semibold text-slate-400 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear Replay Hall
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer disclaimer */}
        <div className="border-t border-white/10 bg-black/35 px-4 py-2.5 text-[10px] text-slate-500">
          100% Virtual GC · Session stats &amp; Bonus Hunt queue persist locally.
        </div>
      </aside>
    </div>
  )
}
