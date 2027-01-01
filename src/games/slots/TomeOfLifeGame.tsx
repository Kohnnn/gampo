import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Flame, Sparkles, X } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { bgmEngine, playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { nextInt } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import { getSlotTemplate, PixiSlotCabinet, type PixiSlotCabinetHandle, type SlotEvaluation, type SlotSpinSpeed } from '../../engines/slot'

const TEMPLATE_ID = 'tome-of-life' as const

type AutoOutcome = { profit: number; won: boolean }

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
    },
  }
}

export function TomeOfLifeGame() {
  const cabinetRef = useRef<PixiSlotCabinetHandle>(null)
  const mountedRef = useRef(true)
  const sequenceRef = useRef(0)
  const chargedRef = useRef(false)
  const freeSpinRef = useRef(false)
  const paidSpinPendingRef = useRef(false)
  const freeSpinTimerRef = useRef<number | null>(null)
  const roundDebitRef = useRef(0)
  const roundPayoutRef = useRef(0)
  const autoResolverRef = useRef<((outcome: AutoOutcome) => void) | null>(null)

  const turboMode = useWalletStore((state) => state.turboMode)
  const setTurboMode = useWalletStore((state) => state.setTurboMode)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const pushToast = useWalletStore((state) => state.pushToast)

  const [stake, setStake] = useState(10)
  const [instantMode, setInstantMode] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [freeSpinsLeft, setFreeSpinsLeft] = useState(0)
  const [freeSpinsTotal, setFreeSpinsTotal] = useState(0)
  const [anticipation, setAnticipation] = useState(false)
  const [expandingSpecial, setExpandingSpecial] = useState(false)
  const [lastResult, setLastResult] = useState<SlotEvaluation | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<BetResult | null>(null)
  const [paytableOpen, setPaytableOpen] = useState(false)
  const [chapter, setChapter] = useState(1)

  const speed: SlotSpinSpeed = instantMode ? 'instant' : turboMode ? 'turbo' : 'normal'
  const template = useMemo(() => getSlotTemplate(TEMPLATE_ID), [])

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
    setExpandingSpecial(true)
    playSound('slotStart')
    cabinetRef.current?.spin(speed)
  }, [freeSpinsLeft, spinning, speed])

  useEffect(() => {
    if (freeSpinsLeft <= 0 || spinning) return undefined
    const delay = speed === 'instant' ? 80 : speed === 'turbo' ? 220 : 620
    freeSpinTimerRef.current = window.setTimeout(launchFreeSpin, delay)
    return () => {
      if (freeSpinTimerRef.current !== null) window.clearTimeout(freeSpinTimerRef.current)
    }
  }, [freeSpinsLeft, launchFreeSpin, speed, spinning])

  useEffect(() => {
    if (!paidSpinPendingRef.current || !spinning || freeSpinRef.current) return
    paidSpinPendingRef.current = false
    cabinetRef.current?.spin(speed)
  }, [speed, spinning, stake])

  const startPaidSpin = useCallback((requestedStake: number, onSettled?: (outcome: AutoOutcome) => void) => {
    // CRITICAL P0: Clear any active big-win overlay immediately on every new spin (manual or auto)
    setBigWin(null)
    if (spinning || freeSpinsLeft > 0 || !cabinetRef.current) {
      onSettled?.({ profit: 0, won: false })
      return
    }
    const safeStake = Math.max(1, Number.isFinite(requestedStake) ? requestedStake : 1)
    if (!placeStake(safeStake, 'tomeoflife')) {
      pushToast({
        id: `tome-balance-${Date.now()}`,
        title: 'Spin paused',
        message: 'Practice balance is too low for that practice stake.',
        tone: 'warning',
        createdAt: Date.now(),
      })
      onSettled?.({ profit: 0, won: false })
      return
    }
    roundDebitRef.current = safeStake
    roundPayoutRef.current = 0
    autoResolverRef.current = onSettled ?? null
    setStake(safeStake)
    paidSpinPendingRef.current = true
    chargedRef.current = true
    freeSpinRef.current = false
    setSpinning(true)
    setExpandingSpecial(false)
    setAnticipation(false)
    playSound('click')
  }, [freeSpinsLeft, placeStake, pushToast, spinning])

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
      startPaidSpin(activeStake, resolve)
    })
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
    setExpandingSpecial(result.freeSpinsAwarded > 0 || freeSpinsLeft > 0)
    playSound(result.totalPayout >= stake * 10 ? 'bigwin' : result.totalPayout > 0 ? 'win' : 'lose')
    const payout = round2(result.totalPayout)
    roundPayoutRef.current = round2(roundPayoutRef.current + payout)

    const entry = makeResult(result, isFreeRound ? 0 : stake, sequenceRef.current++)
    setResults((current) => [entry, ...current].slice(0, 8))
    creditReturn(payout, 'tomeoflife', {
      template: TEMPLATE_ID,
      freeSpin: isFreeRound,
      multiplier: result.multiplier,
    })
    if (payout >= stake * 10 && !isFreeRound) setBigWin(entry)

    if (result.freeSpinsAwarded > 0) {
      setFreeSpinsTotal(result.freeSpinsAwarded)
      setFreeSpinsLeft((current) => current + result.freeSpinsAwarded)
      playSound('deal')
      pushToast({
        id: `tome-free-${Date.now()}`,
        title: 'Chapter unlocked',
        message: `${result.freeSpinsAwarded} free spins are ready.`,
        tone: 'success',
        createdAt: Date.now(),
      })
      return
    }

    if (freeSpinsLeft <= 0) {
      settleAutoIfComplete()
    }
  }, [creditReturn, freeSpinsLeft, pushToast, settleAutoIfComplete, stake])

  const winningCells = lastResult?.winningCells ?? []
  const winKey = new Set(winningCells.map(([column, row]) => `${column}-${row}`))
  const paytable = template.symbols.filter((symbol) => symbol.kind === 'regular' || symbol.kind === 'wild' || symbol.kind === 'scatter')

  const expectedMult = lastResult?.multiplier && lastResult.multiplier > 0 ? round2(lastResult.multiplier) : 2.5

  return (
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
            <div className="flex items-center gap-2 font-semibold"><BookOpen className="h-4 w-4 text-violet-300" /> Tome chapter {chapter}</div>
            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">5 × 3 reels · free spins expand the chapter wild</p>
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
          {spinning && (
            <button
              type="button"
              onClick={() => cabinetRef.current?.slamStop()}
              className="w-full rounded-xl border border-violet-300/70 bg-violet-400/20 px-3 py-2 text-xs font-extrabold text-violet-100 transition hover:bg-violet-400/30"
            >
              Slam Stop Reels (Space)
            </button>
          )}
          <button
            type="button"
            onClick={() => setPaytableOpen(true)}
            className="w-full rounded-xl border border-[var(--accent-gold)]/35 bg-[var(--accent-gold)]/10 px-3 py-2 text-xs font-semibold text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/20"
          >
            How it pays
          </button>
        </>
      )}
    >
      <section className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_50%_10%,rgba(139,92,246,.22),transparent_52%),var(--bg-panel)] p-3 shadow-xl sm:p-5">
        <div className="pointer-events-none absolute inset-0 opacity-35 [background-image:linear-gradient(rgba(139,92,246,.06)_1px,transparent_1px),linear-gradient(90deg,rgba(139,92,246,.06)_1px,transparent_1px)] [background-size:28px_28px]" />
        {anticipation && <div className="pointer-events-none absolute inset-x-8 top-16 h-1 animate-pulse bg-gradient-to-r from-transparent via-fuchsia-300 to-transparent shadow-[0_0_22px_rgba(217,70,239,.9)]" aria-label="Scatter anticipation beam" />}
        <div className="relative mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-1.5 text-xs font-bold text-[var(--text-primary)]">
            <Flame className="h-3.5 w-3.5 text-fuchsia-300" />
            {freeSpinsLeft > 0 ? `${freeSpinsLeft} Free Spins` : `Chapter ${chapter} · 5×3`}
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>
        <div
          onClick={() => {
            if (spinning) cabinetRef.current?.slamStop()
          }}
          className={`relative min-h-[400px] overflow-hidden rounded-2xl border border-violet-300/15 bg-black/30 p-2 ${spinning ? 'cursor-pointer' : ''}`}
        >
          <PixiSlotCabinet
            ref={cabinetRef}
            templateId={TEMPLATE_ID}
            stake={stake}
            spinSpeed={speed}
            freeSpins={freeSpinsLeft}
            onSpinComplete={handleSpinComplete}
            ariaLabel="Tome of Life five by three slot cabinet"
            className="min-h-[400px]"
          />
          <div className="pointer-events-none absolute inset-x-6 bottom-12 grid grid-cols-5 gap-1 opacity-70" aria-label="Glowing win cell halos">
            {Array.from({ length: 15 }, (_, index) => {
              const column = index % 5
              const row = Math.floor(index / 5)
              const active = winKey.has(`${column}-${row}`)
              return <span key={`${column}-${row}`} className={`h-8 rounded-lg border transition-all ${active ? 'border-gold-200 bg-gold-300/25 shadow-[0_0_18px_rgba(250,204,21,.8)]' : 'border-transparent'}`} />
            })}
          </div>
          {expandingSpecial && (
            <>
              <div className="pointer-events-none absolute inset-3 grid grid-cols-5 grid-rows-3 gap-1 opacity-60" aria-label="Expanding chapter wild">
                <span className="col-span-5 row-span-3 rounded-2xl border border-fuchsia-300/50 bg-fuchsia-400/10 shadow-[inset_0_0_35px_rgba(217,70,239,.45),0_0_35px_rgba(217,70,239,.3)]" />
              </div>
              <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center">
                <span className="rounded-full border border-fuchsia-300/40 bg-fuchsia-500/15 px-4 py-2 text-xs font-bold tracking-[.2em] text-fuchsia-100 uppercase shadow-[0_0_24px_rgba(217,70,239,.45)]">
                  <Sparkles className="mr-2 inline h-4 w-4" />Chapter wild expands
                </span>
              </div>
            </>
          )}
        </div>
        <div className="relative mt-3 flex flex-wrap items-center justify-between gap-2 px-2 text-xs">
          <div className="text-[var(--text-secondary)]">
            {lastResult ? `Last page ${formatCredits(lastResult.totalPayout)} · ${formatMultiplier(lastResult.multiplier)}` : 'Reveal a page to begin.'}
          </div>
          <div className="text-[11px] capitalize text-[var(--text-muted)]">Speed · {speed}</div>
        </div>
        {freeSpinsTotal > 0 && (
          <div className="relative mt-3 rounded-xl border border-fuchsia-300/20 bg-fuchsia-400/5 px-3 py-2 text-center text-xs text-fuchsia-100">
            Free-spin chapter {freeSpinsTotal - freeSpinsLeft + (freeSpinsLeft > 0 ? 1 : 0)} of {freeSpinsTotal}
          </div>
        )}
      </section>

      {paytableOpen && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Tome of Life paytable">
          <div className="w-full max-w-lg rounded-3xl border border-violet-300/30 bg-[var(--bg-panel)] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] tracking-[.25em] text-violet-300 uppercase">Chapter ledger</p>
                <h3 className="mt-1 text-xl font-bold text-[var(--text-primary)]">How it pays</h3>
              </div>
              <button type="button" onClick={() => setPaytableOpen(false)} aria-label="Close paytable">
                <X className="h-5 w-5 text-[var(--text-secondary)]" />
              </button>
            </div>
            <div className="mt-4 space-y-2">
              {paytable.map((symbol) => (
                <div key={symbol.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 px-3 py-2">
                  <span className="font-semibold" style={{ color: `#${symbol.color.toString(16).padStart(6, '0')}` }}>{symbol.label}</span>
                  <span className="text-xs text-[var(--text-secondary)]">3× {symbol.payouts[3] ?? 0} · 4× {symbol.payouts[4] ?? 0} · 5× {symbol.payouts[5] ?? 0}</span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-[11px] text-[var(--text-muted)]">All outcomes use the displayed practice-credit paytable.</p>
          </div>
        </div>
      )}

      <BigWinOverlay open={Boolean(bigWin)} amount={bigWin?.payout ?? 0} multiplier={bigWin?.multiplier} onClose={() => setBigWin(null)} />
    </GameWorkspace>
  )
}
