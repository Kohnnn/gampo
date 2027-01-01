import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Flame, Sparkles, X } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier } from '../../core/format'
import { nextInt } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import { getSlotTemplate, PixiSlotCabinet, slotTemplates, type PixiSlotCabinetHandle, type SlotEvaluation } from '../../engines/slot'

const TEMPLATE_ID = 'tome-of-life' as const

type Speed = 'normal' | 'turbo' | 'instant'

function makeResult(result: SlotEvaluation, stake: number, sequence: number): BetResult {
  return {
    id: `tome-${result.fairness.nonce}-${sequence}`,
    game: 'tomeoflife',
    stake,
    payout: result.totalPayout,
    net: result.totalPayout - stake,
    multiplier: stake > 0 ? result.totalPayout / stake : 0,
    won: result.totalPayout > 0,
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
  const [stake, setStake] = useState(10)
  const [speed, setSpeed] = useState<Speed>('normal')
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
  const [rowsConfigured, setRowsConfigured] = useState(false)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const pushToast = useWalletStore((state) => state.pushToast)
  const template = useMemo(() => getSlotTemplate(TEMPLATE_ID), [rowsConfigured])

  useEffect(() => {
    const original = slotTemplates[TEMPLATE_ID]
    if (original.rows === 3) return undefined
    slotTemplates[TEMPLATE_ID] = { ...original, rows: 3 }
    setRowsConfigured(true)
    return () => {
      slotTemplates[TEMPLATE_ID] = original
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (freeSpinTimerRef.current !== null) window.clearTimeout(freeSpinTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!paytableOpen || typeof window === 'undefined') return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setPaytableOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paytableOpen])

  const launchFreeSpin = useCallback(() => {
    if (!mountedRef.current || spinning || freeSpinsLeft <= 0) return
    setFreeSpinsLeft((remaining) => Math.max(0, remaining - 1))
    setChapter(nextInt('tome:chapter', 9) + 1)
    freeSpinRef.current = true
    setSpinning(true)
    setExpandingSpecial(true)
    playSound('spin')
    cabinetRef.current?.spin(speed)
  }, [freeSpinsLeft, spinning, speed])

  useEffect(() => {
    if (freeSpinsLeft <= 0 || spinning) return undefined
    freeSpinTimerRef.current = window.setTimeout(launchFreeSpin, speed === 'instant' ? 120 : 680)
    return () => {
      if (freeSpinTimerRef.current !== null) window.clearTimeout(freeSpinTimerRef.current)
    }
  }, [freeSpinsLeft, launchFreeSpin, speed, spinning])

  useEffect(() => {
    if (!paidSpinPendingRef.current || !spinning || freeSpinRef.current) return
    paidSpinPendingRef.current = false
    cabinetRef.current?.spin(speed)
  }, [speed, spinning, stake])

  const startPaidSpin = useCallback((requestedStake: number) => {
    if (spinning || freeSpinsLeft > 0 || !cabinetRef.current) return
    const safeStake = Math.max(1, Number.isFinite(requestedStake) ? requestedStake : 1)
    if (!placeStake(safeStake, 'tomeoflife')) {
      pushToast({ id: `tome-balance-${Date.now()}`, title: 'Spin paused', message: 'Practice balance is too low for that stake.', tone: 'warning', createdAt: Date.now() })
      return
    }
    setStake(safeStake)
    paidSpinPendingRef.current = true
    chargedRef.current = true
    freeSpinRef.current = false
    setSpinning(true)
    setExpandingSpecial(false)
    setAnticipation(false)
    playSound('click')
  }, [freeSpinsLeft, placeStake, pushToast, spinning, speed])

  const handlePlay = useCallback((requestedStake: number) => {
    startPaidSpin(requestedStake)
  }, [startPaidSpin])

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
    const entry = makeResult(result, isFreeRound ? 0 : stake, sequenceRef.current++)
    setResults((current) => [entry, ...current].slice(0, 8))
    creditReturn(result.totalPayout, 'tomeoflife', {
      template: TEMPLATE_ID,
      freeSpin: isFreeRound,
      multiplier: result.multiplier,
    })
    if (result.totalPayout >= stake * 10 && !isFreeRound) setBigWin(entry)
    if (result.freeSpinsAwarded > 0) {
      setFreeSpinsTotal(result.freeSpinsAwarded)
      setFreeSpinsLeft(result.freeSpinsAwarded)
      playSound('deal')
      pushToast({ id: `tome-free-${Date.now()}`, title: 'Chapter unlocked', message: `${result.freeSpinsAwarded} free spins are ready.`, tone: 'success', createdAt: Date.now() })
    }
  }, [creditReturn, freeSpinsLeft, pushToast, stake])

  const winningCells = lastResult?.winningCells ?? []
  const winKey = new Set(winningCells.map(([column, row]) => `${column}-${row}`))
  const paytable = template.symbols.filter((symbol) => symbol.kind === 'regular' || symbol.kind === 'wild' || symbol.kind === 'scatter')

  return (
    <GameWorkspace
      game="tomeoflife"
      onPlay={handlePlay}
      results={results}
      activeRound={spinning || freeSpinsLeft > 0}
      betDockChildren={(
        <>
          <div className="rounded-xl border border-violet-400/20 bg-violet-400/5 px-3 py-2 text-xs text-violet-100">
            <div className="flex items-center gap-2 font-semibold"><BookOpen className="h-4 w-4 text-violet-300" /> Tome chapter {chapter}</div>
            <p className="mt-1 text-[11px] text-slate-400">5 × 3 reels · free spins expand the chapter wild</p>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(['normal', 'turbo', 'instant'] as const).map((option) => <button key={option} type="button" onClick={() => setSpeed(option)} className={`rounded-lg border px-2 py-2 text-[10px] capitalize ${speed === option ? 'border-violet-300/70 bg-violet-400/20 text-violet-100' : 'border-white/10 text-slate-500'}`} aria-pressed={speed === option}>{option}</button>)}
          </div>
          <button type="button" onClick={() => setPaytableOpen(true)} className="w-full rounded-xl border border-gold-400/30 bg-gold-400/10 px-3 py-2 text-xs font-semibold text-gold-200">How it pays</button>
        </>
      )}
    >
      <section className="relative overflow-hidden rounded-3xl border border-violet-300/20 bg-[radial-gradient(circle_at_50%_10%,rgba(139,92,246,.28),transparent_50%),linear-gradient(145deg,#090615,#120d25_48%,#07050f)] p-3 shadow-[0_0_70px_rgba(88,28,135,.2)] sm:p-5">
        <div className="pointer-events-none absolute inset-0 opacity-40 [background-image:linear-gradient(rgba(139,92,246,.06)_1px,transparent_1px),linear-gradient(90deg,rgba(139,92,246,.06)_1px,transparent_1px)] [background-size:28px_28px]" />
        {anticipation && <div className="pointer-events-none absolute inset-x-8 top-16 h-1 animate-pulse bg-gradient-to-r from-transparent via-fuchsia-300 to-transparent shadow-[0_0_22px_rgba(217,70,239,.9)]" aria-label="Scatter anticipation beam" />}
        <div className="relative mb-3 flex flex-wrap items-center justify-between gap-2 px-2">
          <div>
            <p className="text-[10px] font-bold tracking-[.32em] text-violet-300 uppercase">Dark arcana · 5 × 3</p>
            <h2 className="mt-1 text-xl font-black text-white">Tome of Life</h2>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-violet-300/20 bg-black/30 px-3 py-2 text-xs text-violet-100">
            <Flame className="h-4 w-4 text-fuchsia-300" />
            {freeSpinsLeft > 0 ? `${freeSpinsLeft} free spins left` : 'Chapter dormant'}
          </div>
        </div>
        <div className="relative min-h-[380px] overflow-hidden rounded-2xl border border-violet-300/15 bg-black/30 p-2">
          <PixiSlotCabinet ref={cabinetRef} templateId={TEMPLATE_ID} stake={stake} spinSpeed={speed} onSpinComplete={handleSpinComplete} ariaLabel="Tome of Life five by three slot cabinet" className="min-h-[380px]" />
          <div className="pointer-events-none absolute inset-x-6 bottom-12 grid grid-cols-5 gap-1 opacity-70" aria-label="Glowing win cell halos">
            {Array.from({ length: 15 }, (_, index) => {
              const column = index % 5
              const row = Math.floor(index / 5)
              const active = winKey.has(`${column}-${row}`)
              return <span key={`${column}-${row}`} className={`h-8 rounded-lg border transition-all ${active ? 'border-gold-200 bg-gold-300/25 shadow-[0_0_18px_rgba(250,204,21,.8)]' : 'border-transparent'}`} />
            })}
          </div>
          {expandingSpecial && <><div className="pointer-events-none absolute inset-3 grid grid-cols-5 grid-rows-3 gap-1 opacity-60" aria-label="Expanding chapter wild"><span className="col-span-5 row-span-3 rounded-2xl border border-fuchsia-300/50 bg-fuchsia-400/10 shadow-[inset_0_0_35px_rgba(217,70,239,.45),0_0_35px_rgba(217,70,239,.3)]" /></div><div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center"><span className="rounded-full border border-fuchsia-300/40 bg-fuchsia-500/15 px-4 py-2 text-xs font-bold tracking-[.2em] text-fuchsia-100 uppercase shadow-[0_0_24px_rgba(217,70,239,.45)]"><Sparkles className="mr-2 inline h-4 w-4" />Chapter wild expands</span></div></>}
        </div>
        <div className="relative mt-3 flex flex-wrap items-center justify-between gap-2 px-2 text-xs">
          <div className="text-slate-400">{lastResult ? `Last page ${formatCredits(lastResult.totalPayout)} · ${formatMultiplier(lastResult.multiplier)}` : 'Reveal a page to begin.'}</div>
          <div className="text-[11px] capitalize text-slate-500">Speed · {speed}</div>
        </div>
        {freeSpinsTotal > 0 && <div className="relative mt-3 rounded-xl border border-fuchsia-300/20 bg-fuchsia-400/5 px-3 py-2 text-center text-xs text-fuchsia-100">Free-spin chapter {freeSpinsTotal - freeSpinsLeft + (freeSpinsLeft > 0 ? 1 : 0)} of {freeSpinsTotal}</div>}
      </section>
      {paytableOpen && <div className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Tome of Life paytable" onClick={(event) => { if (event.target === event.currentTarget) setPaytableOpen(false) }}><div className="w-full max-w-lg rounded-3xl border border-violet-300/30 bg-obsidian-900 p-5 shadow-2xl"><div className="flex items-center justify-between"><div><p className="text-[10px] tracking-[.25em] text-violet-300 uppercase">Chapter ledger</p><h3 className="mt-1 text-xl font-bold text-white">How it pays</h3></div><button type="button" onClick={() => setPaytableOpen(false)} aria-label="Close paytable"><X className="h-5 w-5 text-slate-400" /></button></div><div className="mt-4 space-y-2">{paytable.map((symbol) => <div key={symbol.id} className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2"><span className="font-semibold" style={{ color: `#${symbol.color.toString(16).padStart(6, '0')}` }}>{symbol.label}</span><span className="text-xs text-slate-400">3× {symbol.payouts[3] ?? 0} · 4× {symbol.payouts[4] ?? 0} · 5× {symbol.payouts[5] ?? 0}</span></div>)}</div><p className="mt-4 text-[11px] text-slate-500">All outcomes use the displayed practice-credit paytable.</p></div></div>}
      <BigWinOverlay open={Boolean(bigWin)} amount={bigWin?.payout ?? 0} multiplier={bigWin?.multiplier} onClose={() => setBigWin(null)} />
    </GameWorkspace>
  )
}
