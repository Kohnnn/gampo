import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Flame, Grid3X3, HelpCircle, Layers, Sparkles, X, Zap } from 'lucide-react'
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

type PendingSpin = {
  stake: number
  roundDebit: number
  roundPayout: number
  freeRemaining: number
  featureTrigger: boolean
  globalMultiplier: number
  stickyWildReels: number[]
  onSettled?: (outcome: AutoOutcome) => void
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
    },
  }
}

function mechanicSummaryText(family: string, title: string): string {
  switch (family) {
    case 'megaways':
      return `${title} rolls variable 2–6 symbol reel heights every spin for up to 46,656 ways to win, chaining into cascading tumbles with rising multipliers.`
    case 'tumble':
      return `${title} bursts winning clusters or paylines and drops fresh symbols into place, climbing the progressive cascade multiplier ladder (1× → 2× → 3× → 5× → 8× → 12×).`
    case 'expanding-wilds':
      return `${title} expands landed wild symbols across full reels with duel/slash multiplier overlays, locking sticky wild columns across Free Spins rounds.`
    case 'collector':
      return `${title} stamps practice-credit multiplier values onto vault/money symbols and collects every visible tag when Collector Wilds or 3+ Bonus symbols land.`
    default:
      return `${title} evaluates classic paylines with expanding scatter triggers and Free Spins bonus rounds.`
  }
}

export function SlotsGame({ initialTemplateId, standalone = false }: SlotsGameProps) {
  const cabinetRef = useRef<PixiSlotCabinetHandle>(null)
  const pendingRef = useRef<PendingSpin | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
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
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [lastEvaluation, setLastEvaluation] = useState<SlotEvaluation | null>(null)

  const speed: SlotSpinSpeed = instantMode ? 'instant' : turboMode ? 'turbo' : 'normal'
  const speedRef = useRef<SlotSpinSpeed>(speed)
  useEffect(() => {
    speedRef.current = speed
  }, [speed])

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

  useEffect(() => {
    if (initialTemplateId && slotTemplates[initialTemplateId]) {
      setTemplateId(initialTemplateId)
      setLastEvaluation(null)
      setBigWin(null)
      setFreeSpins(0)
      setGlobalMult(1)
    }
  }, [initialTemplateId])

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    if (pendingRef.current?.onSettled) {
      pendingRef.current.onSettled({ profit: 0, won: false })
      pendingRef.current = null
    }
    bgmEngine.stopBgm()
  }, [])

  const template = slotTemplates[templateId]
  const workspaceGame = (standalone ? templateId : 'slots') as GameSlug

  useEffect(() => {
    const bgmFolder =
      (template as { bgmFolder?: string }).bgmFolder ||
      SLOT_BGM_FOLDERS[template.id] ||
      template.id
    bgmEngine.playSlotBgm(bgmFolder, freeSpins > 0 ? 'bonus' : 'idle')
  }, [freeSpins, template])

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
      persistentMultiplier: pending.globalMultiplier,
      stickyWildReels: pending.stickyWildReels,
    })
  }, [])

  const finishOrContinue = useCallback((pending: PendingSpin) => {
    if (pending.freeRemaining > 0) {
      setFreeSpins(pending.freeRemaining)
      setGlobalMult(pending.globalMultiplier)
      queue(startFreeSpin)
      return
    }
    setFreeSpins(0)
    setGlobalMult(1)
    const resolver = pending.onSettled
    const profit = round2(pending.roundPayout - pending.roundDebit)
    pendingRef.current = null
    setBusy(false)
    resolver?.({ profit, won: profit > 0 })
  }, [queue, startFreeSpin])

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

    const newlyAwarded =
      evaluation.freeSpinsAwarded + (pending.featureTrigger && !freeSpin && evaluation.freeSpinsAwarded === 0 ? template.freeSpinCount : 0)

    if (freeSpin) {
      const nextMult = pending.globalMultiplier + (evaluation.totalPayout > 0 ? 1 : 0)
      const nextSticky = Array.from(new Set([...pending.stickyWildReels, ...evaluation.expandedWildReels])).slice(0, 3)
      const remaining = pending.freeRemaining - 1 + evaluation.freeSpinsAwarded
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        freeRemaining: remaining,
        globalMultiplier: nextMult,
        stickyWildReels: nextSticky,
      }
      pendingRef.current = nextPending
      setFreeSpins(remaining)
      setGlobalMult(nextMult)
      if (remaining > 0) queue(startFreeSpin)
      else finishOrContinue({ ...nextPending, freeRemaining: 0 })
      return
    }

    if (newlyAwarded > 0) {
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        freeRemaining: newlyAwarded,
        featureTrigger: false,
        globalMultiplier: 2,
        stickyWildReels: evaluation.expandedWildReels.slice(0, 2),
      }
      pendingRef.current = nextPending
      setFreeSpins(newlyAwarded)
      setGlobalMult(2)
      queue(startFreeSpin)
      return
    }

    finishOrContinue({ ...pending, roundPayout: updatedPayout })
  }, [addResult, creditReturn, finishOrContinue, queue, startFreeSpin, template.freeSpinCount, templateId, workspaceGame])

  const startPaidSpin = useCallback((
    stake: number,
    featureTrigger = false,
    onSettled?: (outcome: AutoOutcome) => void,
  ): boolean => {
    // CRITICAL P0: Clear any active big-win overlay immediately on every new spin (manual or auto)
    setBigWin(null)
    if (busy || pendingRef.current || !cabinetRef.current) {
      onSettled?.({ profit: 0, won: false })
      return false
    }
    const adjustedStake = round2(stake * (ante ? 1.25 : 1))
    const debit = featureTrigger ? round2(adjustedStake * 50) : adjustedStake
    if (!placeStake(debit, workspaceGame)) {
      playSound('lose')
      onSettled?.({ profit: 0, won: false })
      return false
    }
    playSound('chip')
    pendingRef.current = {
      stake: adjustedStake,
      roundDebit: debit,
      roundPayout: 0,
      freeRemaining: 0,
      featureTrigger,
      globalMultiplier: 1,
      stickyWildReels: [],
      onSettled,
    }
    setCabinetStake(adjustedStake)
    setBusy(true)
    queue(() =>
      cabinetRef.current?.spin(speedRef.current, {
        guaranteedScatters: featureTrigger ? 3 : 0,
      }),
    )
    return true
  }, [ante, busy, placeStake, queue, workspaceGame])

  const handlePlay = useCallback((stake: number) => {
    setBigWin(null)
    if (busy || pendingRef.current) {
      cabinetRef.current?.slamStop()
      return
    }
    startPaidSpin(stake, false)
  }, [busy, startPaidSpin])

  const handleAutoTick = useCallback(async (): Promise<AutoOutcome> => {
    setBigWin(null)
    const stake = readDockStake(workspaceGame, cabinetStake)
    return new Promise<AutoOutcome>((resolve) => {
      startPaidSpin(stake, false, resolve)
    })
  }, [cabinetStake, startPaidSpin, workspaceGame])

  const handleFeatureTrigger = useCallback(() => {
    setBigWin(null)
    const stake = readDockStake(workspaceGame, cabinetStake)
    startPaidSpin(stake, true)
  }, [cabinetStake, startPaidSpin, workspaceGame])

  const speedLabel = speed === 'normal' ? 'Normal' : speed === 'turbo' ? 'Turbo' : 'Instant'
  const featureCostMultiplier = useMemo(() => round2(50 * (ante ? 1.25 : 1)), [ante])
  const featureDebit = round2(cabinetStake * featureCostMultiplier)

  const telemetryCards = useMemo(() => {
    const cards: Array<[string, string]> = []
    if (template.mechanicFamily === 'megaways') {
      cards.push(['Ways to Win', lastEvaluation ? `${lastEvaluation.waysToWin.toLocaleString()} ways` : 'Up to 46,656'])
    } else if (template.mechanicFamily === 'tumble') {
      cards.push([
        'Cascade Chain',
        lastEvaluation && lastEvaluation.cascades.length > 0
          ? `${lastEvaluation.cascades.length} drop${lastEvaluation.cascades.length === 1 ? '' : 's'} · ${lastEvaluation.cascadeMultiplier}×`
          : 'Ready',
      ])
    } else if (template.mechanicFamily === 'expanding-wilds') {
      const duelSum = lastEvaluation?.duelMultipliers.reduce((s, d) => s + d.value, 0) ?? 0
      cards.push([
        'Wild / Duel Boost',
        lastEvaluation && lastEvaluation.expandedWildReels.length > 0
          ? `${lastEvaluation.expandedWildReels.length} reel${lastEvaluation.expandedWildReels.length === 1 ? '' : 's'} · ${duelSum}×`
          : `Up to ${template.duelMaxMultiplier ?? 25}×`,
      ])
    } else if (template.mechanicFamily === 'collector') {
      cards.push([
        'Vault Collected',
        lastEvaluation && lastEvaluation.collectorTotal > 0 ? formatCredits(lastEvaluation.collectorTotal) : '0.00 GC',
      ])
    } else {
      cards.push(['Volatility', template.volatility])
    }

    cards.push(['Multiplier', lastEvaluation ? formatMultiplier(lastEvaluation.effectiveMultiplier) : `${globalMult}×`])
    cards.push(['Last Return', lastEvaluation ? formatCredits(lastEvaluation.totalPayout) : '0.00 GC'])
    cards.push([
      'Status',
      freeSpins > 0 ? `Free Spins (${freeSpins})` : busy ? `Spinning · ${speedLabel}` : `Ready · ${speedLabel}`,
    ])
    return cards
  }, [busy, freeSpins, globalMult, lastEvaluation, speedLabel, template])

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
                  <p className="truncate text-[11px] text-[var(--text-secondary)]">{template.mechanicLabel}</p>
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
                    setLastEvaluation(null)
                    setBigWin(null)
                  }}
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-2 text-xs text-[var(--text-primary)] disabled:opacity-40"
                >
                  {studioTemplateIds.map((id) => (
                    <option key={id} value={id}>
                      {slotTemplates[id].title} — {slotTemplates[id].mechanicLabel}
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
              <span className="text-xs text-[var(--text-secondary)]">Ante Boost 1.25×</span>
              <button
                type="button"
                onClick={() => setAnte((value) => !value)}
                aria-pressed={ante}
                aria-label="Toggle ante boost"
                className={`h-5 w-9 rounded-full p-0.5 transition ${ante ? 'bg-[var(--accent-gold)]' : 'bg-[var(--bg-surface-hover)]'}`}
              >
                <span className={`block h-4 w-4 rounded-full bg-white transition ${ante ? 'translate-x-4' : ''}`} />
              </button>
            </div>

            <button
              type="button"
              disabled={busy || balance < featureDebit}
              onClick={handleFeatureTrigger}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-violet-300/40 bg-violet-400/10 px-3 py-2.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-400/20 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Practice Feature Trigger · {featureCostMultiplier.toFixed(0)}× ({formatCredits(featureDebit)})
            </button>

            <Link
              to="/slots-lobby"
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/40 px-3 py-2 text-xs text-[var(--text-secondary)] transition hover:border-[var(--accent-gold)]/50 hover:text-[var(--accent-gold)]"
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              Browse All 21 Slots
            </Link>

            {busy && (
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
              {busy ? 'Press Space or click the reels to slam stop.' : `Ready · ${speedLabel} speed · practice credits only`}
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
                {template.mechanicLabel}
              </span>
              <span className="hidden rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] sm:inline">
                {template.mechanicFamily === 'megaways' ? `${template.reels}×(2–6)` : `${template.reels}×${template.rows}`} · {template.volatility}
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
                onClick={() => { setPaytableOpen(true); playSound('click') }}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/40 hover:text-[var(--accent-gold)]"
              >
                <HelpCircle className="h-3 w-3" />
                Paytable
              </button>
            </div>
          </div>

          <div
            onClick={() => {
              if (busy) cabinetRef.current?.slamStop()
            }}
            className={`relative overflow-hidden rounded-2xl border bg-[#070b14] ${busy ? 'cursor-pointer' : ''}`}
            style={{
              borderColor: `${template.atmosphere.accentHex}38`,
              boxShadow: `0 0 50px ${template.atmosphere.accentHex}1c`,
            }}
          >
            <PixiSlotCabinet
              ref={cabinetRef}
              templateId={templateId}
              stake={cabinetStake}
              spinSpeed={speed}
              freeSpins={freeSpins}
              globalMultiplier={globalMult}
              onSpinComplete={handleSpinComplete}
              ariaLabel={`${template.title} practice-credit slot cabinet`}
              className={template.rows >= 5 ? 'h-[456px]' : 'h-[420px] sm:h-[436px]'}
            />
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

      {paytableOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`${template.title} paytable`}
        >
          <div className="max-h-[85vh] w-full max-w-2xl overflow-auto rounded-3xl border border-[var(--accent-gold)]/30 bg-[var(--bg-panel)] p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[.2em] text-[var(--accent-gold)]">Paytable & Mechanics</p>
                <h3 className="mt-1 text-xl font-bold text-[var(--text-primary)]">{template.title}</h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {template.mechanicLabel} · {template.nominalRtpPct.toFixed(1)}% Nominal RTP · {template.volatility} Volatility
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

            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-3 text-xs leading-5 text-[var(--text-secondary)]">
              <Layers className="mr-1.5 inline h-3.5 w-3.5 text-[var(--accent-gold)]" />
              {mechanicSummaryText(template.mechanicFamily, template.title)}
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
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
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      3× {symbol.payouts[3] ?? 0} · 4× {symbol.payouts[4] ?? 0} · 5× {symbol.payouts[5] ?? 0}
                      {template.reels >= 6 && symbol.payouts[6] ? ` · 6× ${symbol.payouts[6]}` : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-xl border border-[var(--accent-primary)]/25 bg-[var(--accent-primary)]/5 p-3 text-xs leading-5 text-[var(--text-secondary)]">
              <Zap className="mr-1 inline h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Landing 3+ Scatter symbols awards {template.freeSpinCount} Free Spins with a persistent global multiplier.
              Practice Feature Trigger lets you jump straight into the Free Spins simulation for 50× practice stake.
              All outcomes use deterministic virtual practice credits only.
            </div>
          </div>
        </div>
      )}
    </>
  )
}
