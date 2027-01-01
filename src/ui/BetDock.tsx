import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Coins, Zap } from 'lucide-react'
import { formatCredits, round2 } from '../core/format'
import { walletStore } from '../core/walletStore'
import type { GameSlug } from '../core/types'

export interface BetDockProps {
  game: GameSlug
  onPlay?: (stake: number, mode: 'manual' | 'auto') => void
  onCashOut?: () => void
  activeRound?: boolean
  children?: ReactNode
  minStake?: number
  maxStake?: number
}

export interface StakeValidation {
  valid: boolean
  value: number | null
  reason?: 'empty' | 'invalid' | 'non-positive' | 'below-min' | 'over-balance' | 'over-max'
}

export function clampBetStake(value: number, minStake: number, maxCap: number): number {
  const safeMin = Number.isFinite(minStake) && minStake > 0 ? minStake : 1
  const safeCap = Number.isFinite(maxCap) && maxCap >= safeMin ? maxCap : safeMin
  if (!Number.isFinite(value) || value <= 0) return safeMin
  return round2(Math.min(Math.max(safeMin, value), safeCap))
}

export function validateBetStake(
  raw: string | number,
  balance: number,
  minStake = 1,
  maxStake?: number,
): StakeValidation {
  const safeMin = Number.isFinite(minStake) && minStake > 0 ? minStake : 1
  const safeBalance = Number.isFinite(balance) && balance >= 0 ? balance : 0
  if (typeof raw === 'string' && raw.trim() === '') {
    return { valid: false, value: null, reason: 'empty' }
  }
  const numeric = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(numeric)) {
    return { valid: false, value: null, reason: 'invalid' }
  }
  if (numeric <= 0) {
    return { valid: false, value: null, reason: 'non-positive' }
  }
  if (numeric < safeMin) {
    return { valid: false, value: numeric, reason: 'below-min' }
  }
  if (maxStake !== undefined && Number.isFinite(maxStake) && numeric > maxStake) {
    return { valid: false, value: numeric, reason: 'over-max' }
  }
  if (numeric > safeBalance) {
    return { valid: false, value: numeric, reason: 'over-balance' }
  }
  return { valid: true, value: round2(numeric) }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as { tagName?: string; isContentEditable?: boolean }
  const tag = String(el.tagName ?? '').toUpperCase()
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    tag === 'BUTTON' ||
    tag === 'A' ||
    Boolean(el.isContentEditable)
  )
}

export function BetDock({
  game,
  onPlay,
  onCashOut,
  activeRound = false,
  children,
  minStake = 1,
  maxStake,
}: BetDockProps) {
  const balance = walletStore((s) => s.balance)
  const [mode, setMode] = useState<'manual' | 'auto'>('manual')
  const safeMin = Number.isFinite(minStake) && minStake > 0 ? minStake : 1
  const [stakeText, setStakeText] = useState(() => String(Math.max(10, safeMin)))
  const reduced = useReducedMotion()
  const submittingRef = useRef(false)
  const activeRoundRef = useRef(activeRound)
  activeRoundRef.current = activeRound

  useEffect(() => {
    if (!activeRound) {
      submittingRef.current = false
    }
  }, [activeRound])

  useEffect(() => () => {
    submittingRef.current = false
  }, [])

  const effectiveMax = maxStake !== undefined && Number.isFinite(maxStake)
    ? Math.max(safeMin, Math.min(maxStake, balance))
    : Math.max(safeMin, balance)
  const cap = maxStake !== undefined && Number.isFinite(maxStake) ? Math.max(safeMin, maxStake) : Math.max(safeMin, balance)
  const validation = validateBetStake(stakeText, balance, safeMin, maxStake)
  const parsedOrFallback = validation.value !== null && validation.value > 0 ? validation.value : safeMin
  const canPlay = Boolean(onPlay) && !activeRound && validation.valid && validation.value !== null

  const applyClampedStake = useCallback(
    (next: number) => {
      if (activeRoundRef.current) return
      const clamped = clampBetStake(next, safeMin, effectiveMax)
      setStakeText(String(clamped))
    },
    [effectiveMax, safeMin],
  )

  const handleTriggerPlay = useCallback(() => {
    if (!onPlay || activeRoundRef.current || submittingRef.current) return
    const check = validateBetStake(stakeText, balance, safeMin, maxStake)
    if (!check.valid || check.value === null) return
    submittingRef.current = true
    try {
      onPlay(check.value, mode)
    } finally {
      queueMicrotask(() => {
        if (!activeRoundRef.current) {
          submittingRef.current = false
        }
      })
    }
  }, [balance, maxStake, mode, onPlay, safeMin, stakeText])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.code !== 'Space' && event.key !== ' ') return
      if (activeRoundRef.current || submittingRef.current) return
      if (isEditableElement(event.target)) return
      if (typeof document !== 'undefined' && document.querySelector?.('[role="dialog"]')) return
      const check = validateBetStake(stakeText, balance, safeMin, maxStake)
      if (!onPlay || !check.valid) return
      event.preventDefault()
      handleTriggerPlay()
    }
    window.addEventListener('keydown', onWindowKeyDown)
    return () => window.removeEventListener('keydown', onWindowKeyDown)
  }, [balance, handleTriggerPlay, maxStake, onPlay, safeMin, stakeText])

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      handleTriggerPlay()
    }
  }

  return (
    <section className="flex w-full flex-col gap-4 rounded-3xl border border-white/10 bg-obsidian-900/90 p-4 lg:w-[320px] lg:shrink-0">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[10px] tracking-[.2em] text-slate-500 uppercase">Bet controls</p>
          <p className="mt-1 text-sm font-semibold text-white">{game}</p>
        </div>
        <Coins className="h-5 w-5 text-gold-300" />
      </div>
      <div className="grid grid-cols-2 rounded-xl bg-black/20 p-1">
        <button
          type="button"
          disabled={activeRound}
          onClick={() => setMode('manual')}
          className={`rounded-lg py-2 text-xs disabled:opacity-40 ${mode === 'manual' ? 'bg-emerald-400/15 text-emerald-200' : 'text-slate-500'}`}
        >
          Manual
        </button>
        <button
          type="button"
          disabled={activeRound}
          onClick={() => setMode('auto')}
          className={`rounded-lg py-2 text-xs disabled:opacity-40 ${mode === 'auto' ? 'bg-emerald-400/15 text-emerald-200' : 'text-slate-500'}`}
        >
          Auto
        </button>
      </div>
      <div>
        <label htmlFor="stake" className="mb-1.5 block text-xs text-slate-500">
          Stake in practice credits
        </label>
        <div
          className={`flex items-center rounded-xl border bg-black/20 px-3 ${
            validation.valid ? 'border-white/10' : 'border-rose-400/60'
          }`}
        >
          <input
            id="stake"
            type="number"
            min={safeMin}
            max={cap}
            step="any"
            disabled={activeRound}
            aria-invalid={!validation.valid}
            value={stakeText}
            onChange={(e) => setStakeText(e.target.value)}
            onKeyDown={handleInputKeyDown}
            className="w-full bg-transparent py-3 text-lg font-bold text-white outline-none disabled:opacity-50"
          />
          <span className="text-xs text-gold-300">GC</span>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {(
            [
              ['½', parsedOrFallback / 2],
              ['2×', parsedOrFallback * 2],
              ['Min', safeMin],
              ['Max', effectiveMax],
            ] as const
          ).map(([label, nextValue]) => (
            <button
              type="button"
              key={label}
              disabled={activeRound || balance < safeMin}
              onClick={() => applyClampedStake(nextValue)}
              className="rounded-lg border border-white/10 px-2 py-1.5 text-[10px] text-slate-400 disabled:opacity-40"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex justify-between rounded-xl border border-white/5 bg-black/20 px-3 py-2 text-xs">
        <span className="text-slate-500">Available</span>
        <span className="text-white">{formatCredits(balance)}</span>
      </div>
      {children && <div className="space-y-2 border-t border-white/10 pt-3">{children}</div>}
      <motion.button
        type="button"
        data-betdock-action="primary"
        disabled={!canPlay}
        aria-disabled={!canPlay}
        onClick={handleTriggerPlay}
        whileTap={reduced ? undefined : { scale: 0.97 }}
        className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-obsidian-950 disabled:opacity-40"
      >
        <Zap className="h-4 w-4" />
        {mode === 'auto' ? 'Start Auto Round' : 'Place Practice Bet'}
      </motion.button>
      {activeRound && onCashOut && (
        <button
          type="button"
          onClick={onCashOut}
          className="rounded-xl border border-gold-400/40 bg-gold-400/10 px-4 py-3 text-sm text-gold-200"
        >
          Cash Out
        </button>
      )}
      <p className="text-center text-[10px] text-slate-600">Practice credits only.</p>
    </section>
  )
}
