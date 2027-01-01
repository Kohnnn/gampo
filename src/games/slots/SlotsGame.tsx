import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HelpCircle, Sparkles, X, Zap } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import { PixiSlotCabinet, type PixiSlotCabinetHandle, type SlotSpinSpeed, type SlotEvaluation } from '../../engines/slot'
import { slotTemplates, type SlotTemplateId } from '../../engines/slot'

const templateIds = Object.keys(slotTemplates) as SlotTemplateId[]
const autoOptions = [10, 25, 50] as const
type AutoCount = (typeof autoOptions)[number]

type PendingSpin = {
  stake: number
  autoRemaining: number
  freeRemaining: number
  bonusBuy: boolean
}

function makeResult(result: SlotEvaluation, stake: number, templateId: SlotTemplateId, freeSpin: boolean): BetResult {
  const payout = round2(result.totalPayout)
  return {
    id: `slots-${Date.now().toString(36)}`,
    game: 'slots',
    stake,
    payout,
    net: round2(payout - stake),
    multiplier: stake > 0 ? round2(payout / stake) : 0,
    won: payout > 0,
    nonce: result.fairness.nonce,
    roll: result.fairness.roll,
    fairness: result.fairness,
    createdAt: Date.now(),
    meta: { templateId, scatterCount: result.scatterCount, freeSpinsAwarded: result.freeSpinsAwarded, freeSpin, bonusTriggered: result.bonusTriggered },
  }
}

export function SlotsGame() {
  const cabinetRef = useRef<PixiSlotCabinetHandle>(null)
  const pendingRef = useRef<PendingSpin | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sequenceRef = useRef(0)
  const [templateId, setTemplateId] = useState<SlotTemplateId>('vault-rush')
  const [speed, setSpeed] = useState<SlotSpinSpeed>('normal')
  const [autoCount, setAutoCount] = useState<AutoCount>(10)
  const [ante, setAnte] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cabinetStake, setCabinetStake] = useState(10)
  const [freeSpins, setFreeSpins] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [paytableOpen, setPaytableOpen] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [lastEvaluation, setLastEvaluation] = useState<SlotEvaluation | null>(null)
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const template = slotTemplates[templateId]

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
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

  const addResult = useCallback((result: SlotEvaluation, stake: number, freeSpin: boolean) => {
    const entry = makeResult(result, stake, templateId, freeSpin)
    entry.id = `slots-${Date.now().toString(36)}-${sequenceRef.current++}`
    setResults((current) => [entry, ...current].slice(0, 8))
    setLastEvaluation(result)
    if (result.totalPayout >= stake * 10) {
      setBigWin({ amount: round2(result.totalPayout), multiplier: stake > 0 ? result.totalPayout / stake : 0 })
      playSound('bigwin')
    }
  }, [templateId])

  const queue = useCallback((action: () => void) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(action, 240)
  }, [])

  const startFreeSpin = useCallback(() => {
    const pending = pendingRef.current
    if (!pending || pending.freeRemaining <= 0) return
    cabinetRef.current?.spin(speed)
  }, [speed])

  const finishOrContinue = useCallback((pending: PendingSpin) => {
    if (pending.freeRemaining > 0) {
      setFreeSpins(pending.freeRemaining)
      queue(startFreeSpin)
      return
    }
    setFreeSpins(0)
    pendingRef.current = null
    setBusy(false)
    if (pending.autoRemaining > 0) {
      queue(() => {
        const stake = pending.stake
        const nextAuto = pending.autoRemaining - 1
        if (!placeStake(stake, 'slots')) {
          pendingRef.current = null
          setBusy(false)
          return
        }
        pendingRef.current = { stake, autoRemaining: nextAuto, freeRemaining: 0, bonusBuy: false }
        setCabinetStake(stake)
        setBusy(true)
        cabinetRef.current?.spin(speed)
      })
    }
  }, [placeStake, queue, speed, startFreeSpin])

  const handleSpinComplete = useCallback((evaluation: SlotEvaluation) => {
    const pending = pendingRef.current
    if (!pending) return
    const freeSpin = pending.freeRemaining > 0
    const payout = round2(evaluation.totalPayout)
    creditReturn(payout, 'slots', { templateId, multiplier: evaluation.multiplier, freeSpin, bonusBuy: pending.bonusBuy, scatterCount: evaluation.scatterCount })
    addResult(evaluation, pending.stake, freeSpin)
    const newlyAwarded = evaluation.freeSpinsAwarded + (pending.bonusBuy && !freeSpin ? template.freeSpinCount : 0)
    if (freeSpin) {
      const remaining = pending.freeRemaining - 1 + evaluation.freeSpinsAwarded
      pendingRef.current = { ...pending, freeRemaining: remaining }
      setFreeSpins(remaining)
      if (remaining > 0) queue(startFreeSpin)
      else finishOrContinue({ ...pending, freeRemaining: 0 })
      return
    }
    if (newlyAwarded > 0) {
      pendingRef.current = { ...pending, freeRemaining: newlyAwarded }
      setFreeSpins(newlyAwarded)
      queue(startFreeSpin)
      return
    }
    finishOrContinue(pending)
  }, [addResult, creditReturn, finishOrContinue, queue, startFreeSpin, template.freeSpinCount, templateId])

  const startPaidSpin = useCallback((stake: number, autoRemaining = 0, bonusBuy = false) => {
    if (busy || !cabinetRef.current) return
    const adjustedStake = round2(stake * (ante ? 1.25 : 1))
    const debit = bonusBuy ? round2(adjustedStake * 50) : adjustedStake
    if (!placeStake(debit, 'slots')) {
      playSound('lose')
      return
    }
    playSound('chip')
    pendingRef.current = { stake: adjustedStake, autoRemaining, freeRemaining: 0, bonusBuy }
    setCabinetStake(adjustedStake)
    setBusy(true)
    queue(() => cabinetRef.current?.spin(speed))
  }, [ante, busy, placeStake, queue, speed])

  const handlePlay = useCallback((stake: number, mode: 'manual' | 'auto') => {
    startPaidSpin(stake, mode === 'auto' ? autoCount - 1 : 0)
  }, [autoCount, startPaidSpin])

  const handleBonusBuy = useCallback((stake: number) => {
    startPaidSpin(stake, 0, true)
  }, [startPaidSpin])

  const speedLabel = speed === 'normal' ? 'Normal' : speed === 'turbo' ? 'Turbo' : 'Instant'
  const bonusCost = useMemo(() => round2(50 * (ante ? 1.25 : 1)), [ante])

  return (
    <>
      <GameWorkspace
        game="slots"
        onPlay={handlePlay}
        results={results}
        activeRound={busy}
        betDockChildren={(
          <>
            <div className="rounded-xl border border-white/10 bg-black/20 p-3">
              <p className="text-[10px] uppercase tracking-[.18em] text-slate-500">Factory controls</p>
              <label className="mt-2 block text-xs text-slate-400" htmlFor="slot-template">Template</label>
              <select id="slot-template" disabled={busy} value={templateId} onChange={(event) => setTemplateId(event.target.value as SlotTemplateId)} className="mt-1 w-full rounded-lg border border-white/10 bg-obsidian-950 px-2 py-2 text-xs text-white disabled:opacity-40">
                {templateIds.map((id) => <option key={id} value={id}>{slotTemplates[id].title}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['normal', 'turbo', 'instant'] as const).map((option) => <button key={option} type="button" onClick={() => setSpeed(option)} className={`rounded-lg border px-2 py-2 text-[10px] capitalize ${speed === option ? 'border-gold-300/70 bg-gold-300/15 text-gold-200' : 'border-white/10 text-slate-500'}`} aria-pressed={speed === option}>{option}</button>)}
            </div>
            <div className="flex items-center justify-between rounded-lg border border-white/10 px-3 py-2">
              <span className="text-xs text-slate-400">Ante 1.25×</span>
              <button type="button" onClick={() => setAnte((value) => !value)} aria-pressed={ante} className={`h-5 w-9 rounded-full p-0.5 transition ${ante ? 'bg-gold-400' : 'bg-slate-700'}`}><span className={`block h-4 w-4 rounded-full bg-white transition ${ante ? 'translate-x-4' : ''}`} /></button>
            </div>
            <div>
              <p className="mb-1 text-xs text-slate-500">Autoplay spins</p>
              <div className="grid grid-cols-3 gap-1.5">{autoOptions.map((count) => <button key={count} type="button" disabled={busy} onClick={() => setAutoCount(count)} className={`rounded-lg border px-2 py-2 text-[10px] ${autoCount === count ? 'border-emerald-300/60 bg-emerald-400/10 text-emerald-200' : 'border-white/10 text-slate-500'} disabled:opacity-40`}>{count}</button>)}</div>
            </div>
            <button type="button" disabled={busy || balance < round2(10 * bonusCost)} onClick={() => handleBonusBuy(10)} className="flex w-full items-center justify-center gap-2 rounded-xl border border-violet-300/40 bg-violet-400/10 px-3 py-2.5 text-xs font-semibold text-violet-200 disabled:opacity-40"><Sparkles className="h-3.5 w-3.5" />Bonus Buy · {bonusCost.toFixed(2)}× stake</button>
            <p className="text-[10px] leading-4 text-slate-600">{busy ? 'Reels are running. Controls unlock when the round settles.' : `Ready · ${speedLabel} speed`}</p>
          </>
        )}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gold-300/20 bg-black/20 px-4 py-3">
            <div><p className="text-[10px] uppercase tracking-[.22em] text-gold-300/80">Gampo Slot Factory</p><h2 className="mt-1 text-xl font-black text-white">{template.title}</h2><p className="text-xs text-slate-400">{template.subtitle} · {template.reels}×{template.rows} reels</p></div>
            <div className="flex items-center gap-2">{freeSpins > 0 && <span className="rounded-full border border-violet-300/40 bg-violet-400/10 px-3 py-1 text-xs text-violet-200">Free Spins {freeSpins}</span>}<button type="button" onClick={() => { setPaytableOpen(true); playSound('click') }} className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 hover:border-gold-300/40 hover:text-gold-200"><HelpCircle className="h-3.5 w-3.5" />How It Pays</button></div>
          </div>
          <div className="relative overflow-hidden rounded-2xl border border-gold-300/20 bg-[#070b14] shadow-[0_0_60px_rgba(212,167,44,.12)]"><PixiSlotCabinet ref={cabinetRef} templateId={templateId} stake={cabinetStake} spinSpeed={speed} onSpinComplete={handleSpinComplete} ariaLabel={`${template.title} practice-credit slot cabinet`} className="min-h-[420px]" /></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[['Speed', speedLabel], ['Multiplier', lastEvaluation ? formatMultiplier(lastEvaluation.multiplier) : '—'], ['Last return', lastEvaluation ? formatCredits(lastEvaluation.totalPayout) : '—'], ['Status', busy ? 'Spinning' : 'Ready']].map(([label, value]) => <div key={label} className="rounded-xl border border-white/10 bg-black/20 px-3 py-2"><p className="text-[10px] uppercase tracking-wider text-slate-500">{label}</p><p className="mt-1 text-sm font-semibold text-white">{value}</p></div>)}</div>
        </div>
      </GameWorkspace>
      <BigWinOverlay open={Boolean(bigWin)} amount={bigWin?.amount ?? 0} multiplier={bigWin?.multiplier} onClose={() => setBigWin(null)} />
      {paytableOpen && <div className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="How it pays" onClick={(event) => { if (event.target === event.currentTarget) setPaytableOpen(false) }}><div className="max-h-[80vh] w-full max-w-2xl overflow-auto rounded-3xl border border-gold-300/30 bg-obsidian-900 p-5 shadow-2xl"><div className="flex items-center justify-between"><div><p className="text-[10px] uppercase tracking-[.2em] text-gold-300">How It Pays</p><h3 className="mt-1 text-xl font-bold text-white">{template.title}</h3></div><button type="button" onClick={() => setPaytableOpen(false)} aria-label="Close paytable" className="rounded-lg p-2 text-slate-500 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button></div><div className="mt-4 grid gap-2 sm:grid-cols-2">{template.symbols.map((symbol) => <div key={symbol.id} className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-3"><span className="font-semibold" style={{ color: `#${symbol.color.toString(16).padStart(6, '0')}` }}>{symbol.label}</span><span className="text-xs text-slate-400">3× {symbol.payouts[3] ?? 0} · 4× {symbol.payouts[4] ?? 0} · 5× {symbol.payouts[5] ?? 0}</span></div>)}</div><div className="mt-4 rounded-xl border border-emerald-300/20 bg-emerald-400/5 p-3 text-xs leading-5 text-slate-400"><Zap className="mr-1 inline h-3.5 w-3.5 text-emerald-300" />Three scatter symbols award the template free-spin feature. All outcomes use the shared deterministic fairness stream and practice credits.</div></div></div>}
    </>
  )
}
