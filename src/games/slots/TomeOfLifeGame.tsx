import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Award, BookOpen, Flame, HelpCircle, Layers, ShieldCheck, Sparkles, X, Zap } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { bgmEngine, playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { nextInt } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import {
  getSlotTemplate,
  PixiSlotCabinet,
  type PixiSlotCabinetHandle,
  type SlotEvaluation,
  type SlotSpinSpeed,
} from '../../engines/slot'
import { chooseBookSpecialSymbol, type SpinSlotOptions } from '../../engines/slot/slotMath'
import type { FeatureBuyTier } from '../../engines/slot/slotTemplates'

const TEMPLATE_ID = 'tome-of-life' as const

type AutoOutcome = { profit: number; won: boolean }

type BonusBanner = {
  kind: 'intro' | 'recap'
  badge: string
  title: string
  subtitle: string
  detail?: string
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-tomeoflife') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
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
  const cabinetRef = useRef<PixiSlotCabinetHandle>(null)
  const mountedRef = useRef(true)
  const sequenceRef = useRef(0)
  const chargedRef = useRef(false)
  const freeSpinRef = useRef(false)
  const paidSpinPendingRef = useRef<SpinSlotOptions | null>(null)
  const freeSpinTimerRef = useRef<number | null>(null)
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const roundDebitRef = useRef(0)
  const roundPayoutRef = useRef(0)
  const bonusPlayedRef = useRef(0)
  const peakMultRef = useRef(1)
  const activeTierRef = useRef<FeatureBuyTier['id'] | undefined>(undefined)
  const autoResolverRef = useRef<((outcome: AutoOutcome) => void) | null>(null)

  const turboMode = useWalletStore((state) => state.turboMode)
  const setTurboMode = useWalletStore((state) => state.setTurboMode)
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const pushToast = useWalletStore((state) => state.pushToast)

  const [stake, setStake] = useState(10)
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
  const [bonusBanner, setBonusBanner] = useState<BonusBanner | null>(null)
  const [chapter, setChapter] = useState(1)

  const speed: SlotSpinSpeed = instantMode ? 'instant' : turboMode ? 'turbo' : 'normal'
  const template = useMemo(() => getSlotTemplate(TEMPLATE_ID), [])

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

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (freeSpinTimerRef.current !== null) window.clearTimeout(freeSpinTimerRef.current)
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
      if (autoResolverRef.current) {
        autoResolverRef.current({ profit: 0, won: false })
        autoResolverRef.current = null
      }
      bgmEngine.stopBgm()
    }
  }, [])

  useEffect(() => {
    const bgmFolder = (template as { bgmFolder?: string }).bgmFolder || 'mummy'
    bgmEngine.playSlotBgm(bgmFolder, freeSpinsLeft > 0 ? 'bonus' : 'idle')
  }, [freeSpinsLeft, template])

  // Spacebar slam-stop mid-spin (and dismiss any open big-win banner)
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
      if (spinning) {
        event.preventDefault()
        event.stopImmediatePropagation()
        cabinetRef.current?.slamStop()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [spinning])

  const settleAutoIfComplete = useCallback(() => {
    if (!autoResolverRef.current) return
    const resolver = autoResolverRef.current
    autoResolverRef.current = null
    const profit = round2(roundPayoutRef.current - roundDebitRef.current)
    resolver({ profit, won: profit > 0 })
  }, [])

  const launchFreeSpin = useCallback(() => {
    if (!mountedRef.current || spinning || freeSpinsLeft <= 0) return
    setBigWin(null)
    setFreeSpinsLeft((remaining) => Math.max(0, remaining - 1))
    setChapter(nextInt('tome:chapter', 9) + 1)
    freeSpinRef.current = true
    setSpinning(true)
    cabinetRef.current?.spin(speed, {
      freeSpin: true,
      featureTier: activeTierRef.current,
      persistentMultiplier: globalMult,
      bookSpecialSymbolId: bookSpecialSymbolId ?? undefined,
    })
  }, [bookSpecialSymbolId, freeSpinsLeft, globalMult, speed, spinning])

  useEffect(() => {
    if (freeSpinsLeft <= 0 || spinning) return undefined
    const delay = speed === 'instant' ? 80 : speed === 'turbo' ? 220 : 540
    freeSpinTimerRef.current = window.setTimeout(launchFreeSpin, delay)
    return () => {
      if (freeSpinTimerRef.current !== null) window.clearTimeout(freeSpinTimerRef.current)
    }
  }, [freeSpinsLeft, launchFreeSpin, speed, spinning])

  useEffect(() => {
    if (!paidSpinPendingRef.current || !spinning || freeSpinRef.current) return
    const spinOpts = paidSpinPendingRef.current
    paidSpinPendingRef.current = null
    cabinetRef.current?.spin(speed, spinOpts)
  }, [speed, spinning, stake])

  const startPaidSpin = useCallback((
    requestedStake: number,
    options?: {
      tier?: FeatureBuyTier
      onSettled?: (outcome: AutoOutcome) => void
    },
  ) => {
    setBigWin(null)
    clearBanner()
    setFeatureBuyOpen(false)
    setPaytableOpen(false)

    if (spinning || freeSpinsLeft > 0 || !cabinetRef.current) {
      options?.onSettled?.({ profit: 0, won: false })
      return
    }
    const safeStake = Math.max(1, Number.isFinite(requestedStake) ? requestedStake : 1)
    const tier = options?.tier
    const boostTier = template.featureBuyTiers.find((t) => t.id === 'boost')
    const costMult = tier ? tier.costMultiplier : ante ? (boostTier?.costMultiplier ?? 1.5) : 1
    const debit = round2(safeStake * costMult)

    if (!placeStake(debit, 'tomeoflife')) {
      playSound('lose')
      pushToast({
        id: `tome-balance-${Date.now()}`,
        title: 'Spin paused',
        message: 'Practice balance is too low for that practice stake.',
        tone: 'warning',
        createdAt: Date.now(),
      })
      options?.onSettled?.({ profit: 0, won: false })
      return
    }

    const startMult = tier?.startMultiplier ?? 1
    const tierId: FeatureBuyTier['id'] | undefined = tier?.id ?? (ante ? 'boost' : undefined)
    roundDebitRef.current = debit
    roundPayoutRef.current = 0
    bonusPlayedRef.current = 0
    peakMultRef.current = startMult
    activeTierRef.current = tierId
    autoResolverRef.current = options?.onSettled ?? null

    setStake(safeStake)
    setGlobalMult(startMult)
    setBookSpecialSymbolId(null)
    setFreeSpinsTotal(0)
    paidSpinPendingRef.current = {
      featureTier: tierId,
      guaranteedScatters: tier?.guaranteedScatters ?? 0,
      persistentMultiplier: startMult,
    }
    chargedRef.current = true
    freeSpinRef.current = false
    setSpinning(true)
    setAnticipation(false)
    playSound('chip')
  }, [ante, clearBanner, freeSpinsLeft, placeStake, pushToast, spinning, template.featureBuyTiers])

  const handlePlay = useCallback((requestedStake: number) => {
    setBigWin(null)
    if (spinning) {
      cabinetRef.current?.slamStop()
      return
    }
    startPaidSpin(requestedStake)
  }, [spinning, startPaidSpin])

  const handleAutoTick = useCallback(async (): Promise<AutoOutcome> => {
    setBigWin(null)
    const activeStake = readDockStake(stake)
    return new Promise<AutoOutcome>((resolve) => {
      startPaidSpin(activeStake, { onSettled: resolve })
    })
  }, [stake, startPaidSpin])

  const handleBuyTier = useCallback((tier: FeatureBuyTier) => {
    const activeStake = readDockStake(stake)
    if (tier.id === 'boost') {
      setAnte(true)
      setFeatureBuyOpen(false)
      startPaidSpin(activeStake, { tier })
      return
    }
    startPaidSpin(activeStake, { tier })
  }, [stake, startPaidSpin])

  const handleSpinComplete = useCallback((result: SlotEvaluation) => {
    const isPaidRound = chargedRef.current
    const isFreeRound = freeSpinRef.current
    if (!isPaidRound && !isFreeRound) return
    chargedRef.current = false
    freeSpinRef.current = false
    setSpinning(false)
    setLastResult(result)
    setAnticipation(result.scatterCount >= 2 && result.freeSpinsAwarded === 0)

    const payout = round2(result.totalPayout)
    roundPayoutRef.current = round2(roundPayoutRef.current + payout)
    peakMultRef.current = Math.max(peakMultRef.current, result.effectiveMultiplier)

    if (isFreeRound) {
      bonusPlayedRef.current += 1
      if (payout > 0) {
        setGlobalMult((m) => m + 1)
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

    const entry = makeResult(result, isFreeRound ? 0 : stake, sequenceRef.current++)
    setResults((current) => [entry, ...current].slice(0, 8))
    creditReturn(payout, 'tomeoflife', {
      template: TEMPLATE_ID,
      freeSpin: isFreeRound,
      multiplier: result.effectiveMultiplier,
      bookSpecialSymbolId: result.bookSpecialSymbolId,
    })
    if (payout >= stake * 10) setBigWin(entry)

    if (result.freeSpinsAwarded > 0) {
      let chosenId = bookSpecialSymbolId
      if (!chosenId) {
        chosenId = chooseBookSpecialSymbol(TEMPLATE_ID, `tome-book-${sequenceRef.current}`)
        setBookSpecialSymbolId(chosenId)
        playSound('slotBookFlip')
      }
      const chosenLabel = template.symbols.find((s) => s.id === chosenId)?.label ?? 'RELIC'
      setFreeSpinsTotal((curr) => curr + result.freeSpinsAwarded)
      setFreeSpinsLeft((current) => current + result.freeSpinsAwarded)
      playSound('slotBonusIntro')
      showBanner(
        {
          kind: 'intro',
          badge: isFreeRound ? 'CHAPTER RETRIGGER!' : 'CHAPTER FREE SPINS',
          title: `${result.freeSpinsAwarded} Free Spins Unlocked`,
          subtitle: `Special Expanding Symbol: ${chosenLabel}`,
          detail: 'Expands full-reel and pays non-adjacent across all 5 lines.',
        },
        3200,
      )
      return
    }

    if (freeSpinsLeft <= 0) {
      if (bonusPlayedRef.current > 0) {
        showBanner(
          {
            kind: 'recap',
            badge: 'CHAPTER RECAP',
            title: `${formatCredits(roundPayoutRef.current)} Won`,
            subtitle: `${bonusPlayedRef.current} Free Spins · Peak ${formatMultiplier(peakMultRef.current)}`,
            detail: 'All virtual GC practice-credit returns credited.',
          },
          4200,
        )
        if (roundPayoutRef.current >= stake * 10) {
          playSound('slotCoinShower')
        }
        setBookSpecialSymbolId(null)
        setGlobalMult(1)
      }
      settleAutoIfComplete()
    }
  }, [bookSpecialSymbolId, creditReturn, freeSpinsLeft, settleAutoIfComplete, showBanner, stake, template.symbols])

  const boostTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'boost'),
    [template.featureBuyTiers],
  )
  const standardTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'standard') ?? template.featureBuyTiers[1],
    [template.featureBuyTiers],
  )
  const activeDockStake = readDockStake(stake)
  const quickBuyPreviewDebit = round2(activeDockStake * (standardTier?.costMultiplier ?? 80))
  const chosenSpecialLabel = bookSpecialSymbolId
    ? template.symbols.find((s) => s.id === bookSpecialSymbolId)?.label ?? 'RELIC'
    : null
  const expectedMult = lastResult?.effectiveMultiplier && lastResult.effectiveMultiplier > 0
    ? round2(lastResult.effectiveMultiplier)
    : 2.5

  return (
    <>
      <GameWorkspace
        game="tomeoflife"
        onPlay={handlePlay}
        results={results}
        activeRound={false}
        supportsAuto
        onAutoTick={handleAutoTick}
        expectedMultiplier={expectedMult}
        turboMode={turboMode}
        betDockChildren={(
          <>
            <div className="rounded-xl border border-violet-400/25 bg-[var(--bg-canvas)]/70 px-3 py-2 text-xs text-[var(--text-primary)]">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span className="flex items-center gap-1.5">
                  <BookOpen className="h-4 w-4 text-violet-300" /> Tome Chapter {chapter}
                </span>
                <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-bold text-violet-200">
                  Max {template.maxWin}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                {chosenSpecialLabel
                  ? `Active Expanding Symbol: ${chosenSpecialLabel}`
                  : '5×3 Book Slot · Special Expanding Symbol Bonus'}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(['normal', 'turbo', 'instant'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => selectSpeed(option)}
                  className={`rounded-lg border px-2 py-2 text-[10px] font-semibold capitalize transition ${
                    speed === option
                      ? 'border-violet-300/70 bg-violet-400/20 text-violet-100'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/50 text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                  {boostTier?.label ?? 'Arcane Ink'} ({boostTier?.costMultiplier ?? 1.5}×)
                </span>
                <span className="block truncate text-[10px] text-[var(--text-muted)]">
                  {boostTier?.subtitle ?? 'Boosted Tome scatter frequency'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => { setAnte((v) => !v); playSound('click') }}
                aria-pressed={ante}
                aria-label="Toggle arcane ink boost"
                className={`h-5 w-9 shrink-0 rounded-full p-0.5 transition ${ante ? 'bg-violet-400' : 'bg-[var(--bg-surface-hover)]'}`}
              >
                <span className={`block h-4 w-4 rounded-full bg-white transition ${ante ? 'translate-x-4' : ''}`} />
              </button>
            </div>

            <button
              type="button"
              disabled={spinning || freeSpinsLeft > 0}
              onClick={openFeatureBuyModal}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-violet-300/50 bg-gradient-to-r from-violet-500/25 via-fuchsia-500/15 to-amber-500/15 px-3 py-2.5 text-xs font-bold text-violet-100 transition hover:border-violet-300/80 disabled:opacity-40"
            >
              <span className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                Practice Feature Buy
              </span>
              <span className="rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 tabular-nums">
                {template.featureBuyTiers.length} Tiers · {formatCredits(quickBuyPreviewDebit)}
              </span>
            </button>

            {spinning && (
              <button
                type="button"
                onClick={() => cabinetRef.current?.slamStop()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-violet-300/70 bg-violet-400/20 px-3 py-2 text-xs font-extrabold text-violet-100 transition hover:bg-violet-400/30"
              >
                <Zap className="h-3.5 w-3.5 fill-current" />
                Slam Stop Reels (Space)
              </button>
            )}

            <button
              type="button"
              onClick={openRulesModal}
              className="w-full rounded-xl border border-[var(--accent-gold)]/35 bg-[var(--accent-gold)]/10 px-3 py-2 text-xs font-semibold text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/20"
            >
              Rules & Paytable
            </button>
          </>
        )}
      >
        <section className="relative overflow-hidden rounded-2xl border border-violet-400/30 bg-[radial-gradient(circle_at_50%_10%,rgba(139,92,246,.22),transparent_52%),var(--bg-panel)] p-3 shadow-xl sm:p-4">
          {anticipation && (
            <div
              className="pointer-events-none absolute inset-x-8 top-14 h-1 animate-pulse bg-gradient-to-r from-transparent via-fuchsia-300 to-transparent shadow-[0_0_22px_rgba(217,70,239,.9)]"
              aria-label="Scatter anticipation beam"
            />
          )}

          <div className="relative mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-full border border-violet-300/40 bg-[var(--bg-canvas)]/85 px-3 py-1 text-xs font-bold text-[var(--text-primary)]">
                <Flame className="h-3.5 w-3.5 text-fuchsia-300" />
                {freeSpinsLeft > 0
                  ? `FS ${freeSpinsLeft} · ${globalMult}×`
                  : `Tome of Life · Chapter ${chapter}`}
              </div>
              {chosenSpecialLabel && (
                <span className="rounded-full border border-amber-300/50 bg-amber-400/15 px-2.5 py-1 text-[11px] font-black text-amber-200">
                  SPECIAL: {chosenSpecialLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <div className="no-scrollbar hidden items-center gap-1.5 overflow-x-auto sm:flex">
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
                onClick={openRulesModal}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-300/35 bg-[var(--bg-canvas)]/70 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:border-violet-300/70"
              >
                <HelpCircle className="h-3 w-3" />
                Rules & Paytable
              </button>
            </div>
          </div>

          <div
            onClick={() => {
              if (spinning) cabinetRef.current?.slamStop()
            }}
            className={`relative overflow-hidden rounded-2xl border border-violet-300/30 bg-[#080412] ${spinning ? 'cursor-pointer' : ''}`}
            style={{ boxShadow: '0 0 48px rgba(168, 85, 247, 0.22)' }}
          >
            <PixiSlotCabinet
              ref={cabinetRef}
              templateId={TEMPLATE_ID}
              stake={stake}
              spinSpeed={speed}
              freeSpins={freeSpinsLeft}
              globalMultiplier={globalMult}
              bookSpecialSymbolId={bookSpecialSymbolId}
              onSpinComplete={handleSpinComplete}
              ariaLabel="Tome of Life five by three slot cabinet"
              className="h-[436px] sm:h-[452px]"
            />

            {/* Non-blocking Bonus Intro / Recap floating banner */}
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
                  className="pointer-events-auto flex max-w-md cursor-pointer items-center gap-3 rounded-2xl border border-violet-300/70 bg-[#0b0719]/92 px-4 py-2.5 shadow-2xl backdrop-blur-md transition hover:scale-[1.01]"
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

          <div className="relative mt-2.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/65 px-3 py-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Special</span>
              <span className="truncate text-xs font-bold text-violet-200">{chosenSpecialLabel ?? 'Book Expand'}</span>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/65 px-3 py-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Multiplier</span>
              <span className="text-xs font-bold text-[var(--text-primary)] tabular-nums">
                {lastResult ? formatMultiplier(lastResult.effectiveMultiplier) : `${globalMult}×`}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/65 px-3 py-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Last Page</span>
              <span className="text-xs font-bold text-[var(--text-primary)] tabular-nums">
                {lastResult ? formatCredits(lastResult.totalPayout) : '0.00 GC'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/65 px-3 py-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Status</span>
              <span className="truncate text-xs font-bold text-[var(--text-primary)] capitalize">
                {freeSpinsLeft > 0
                  ? `FS ${freeSpinsTotal - freeSpinsLeft + 1}/${freeSpinsTotal}`
                  : spinning
                    ? `Spinning · ${speed}`
                    : `Ready · ${speed}`}
              </span>
            </div>
          </div>
        </section>
      </GameWorkspace>

      {/* Multi-Tier Practice Feature Buy Modal */}
      {featureBuyOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Tome of Life practice feature buy"
          onClick={() => setFeatureBuyOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-3xl border border-violet-300/45 bg-[var(--bg-panel)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[.2em] text-violet-300">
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
                  Arcane Chapter Ledger & Paytable
                </p>
                <h3 className="mt-1 text-xl font-black text-[var(--text-primary)]">{template.title}</h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {template.mechanicBadge} · {template.nominalRtpPct.toFixed(1)}% Nominal RTP · {template.volatility} Volatility · Max {template.maxWin}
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
                      src={symbol.asset}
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

            <p className="mt-4 text-[11px] leading-5 text-[var(--text-muted)]">
              {template.rtpDisclosure} Virtual GC practice credits only.
            </p>
          </div>
        </div>
      )}

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.payout ?? 0}
        multiplier={bigWin?.multiplier}
        onClose={() => setBigWin(null)}
      />
    </>
  )
}
