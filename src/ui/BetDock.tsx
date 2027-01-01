import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Infinity as InfinityIcon, Keyboard, Play, Square, Zap } from 'lucide-react'
import { formatCredits, round2 } from '../core/format'
import { walletStore } from '../core/walletStore'
import { playSound } from '../core/audio'
import type { GameSlug } from '../core/types'

export interface BetDockProps {
  game: GameSlug
  onPlay?: (stake: number, mode: 'manual' | 'auto') => void
  onCashOut?: () => void
  activeRound?: boolean
  children?: ReactNode
  minStake?: number
  maxStake?: number
  supportsAuto?: boolean
  onAutoTick?: () => Promise<{ profit: number; won: boolean } | void>
  hotkeyEnabled?: boolean
}

type AutoActionMode = 'reset' | 'increase'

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
  supportsAuto = true,
  onAutoTick,
  hotkeyEnabled = true,
}: BetDockProps) {
  const balance = walletStore((s) => s.balance)
  const reduced = useReducedMotion()
  const safeMin = Number.isFinite(minStake) && minStake > 0 ? minStake : 1

  const [mode, setMode] = useState<'manual' | 'auto'>('manual')
  const [stakeText, setStakeText] = useState(() => String(Math.max(10, safeMin)))

  // Auto-bet configuration state
  const [autoRounds, setAutoRounds] = useState<number>(10) // 0 = unlimited
  const [onWinMode, setOnWinMode] = useState<AutoActionMode>('reset')
  const [onWinPct, setOnWinPct] = useState<number>(0)
  const [onLossMode, setOnLossMode] = useState<AutoActionMode>('reset')
  const [onLossPct, setOnLossPct] = useState<number>(0)
  const [stopOnProfit, setStopOnProfit] = useState<number>(0)
  const [stopOnLoss, setStopOnLoss] = useState<number>(0)

  // Auto-bet live runtime state
  const [autoRunning, setAutoRunning] = useState(false)
  const [roundsDone, setRoundsDone] = useState(0)
  const [sessionProfit, setSessionProfit] = useState(0)
  const [stopReason, setStopReason] = useState<string>('')

  const submittingRef = useRef(false)
  const autoRunningRef = useRef(false)
  const autoTimerRef = useRef<number | null>(null)
  const baseStakeRef = useRef(Math.max(10, safeMin))
  const currentStakeRef = useRef(Math.max(10, safeMin))
  const roundsDoneRef = useRef(0)
  const sessionProfitRef = useRef(0)
  const activeRoundRef = useRef(activeRound)
  activeRoundRef.current = activeRound

  useEffect(() => {
    if (!activeRound) {
      submittingRef.current = false
    }
  }, [activeRound])

  const effectiveMax =
    maxStake !== undefined && Number.isFinite(maxStake)
      ? Math.max(safeMin, Math.min(maxStake, balance))
      : Math.max(safeMin, balance)
  const cap =
    maxStake !== undefined && Number.isFinite(maxStake)
      ? Math.max(safeMin, maxStake)
      : Math.max(safeMin, balance)
  const validation = validateBetStake(stakeText, balance, safeMin, maxStake)
  const parsedOrFallback = validation.value !== null && validation.value > 0 ? validation.value : safeMin
  const locked = activeRound || autoRunning

  const applyClampedStake = useCallback(
    (nextValue: number) => {
      if (activeRoundRef.current || autoRunningRef.current) return
      const clamped = clampBetStake(nextValue, safeMin, effectiveMax)
      setStakeText(String(clamped))
      currentStakeRef.current = clamped
    },
    [effectiveMax, safeMin],
  )

  const stopAuto = useCallback((reason = '') => {
    autoRunningRef.current = false
    setAutoRunning(false)
    if (reason) setStopReason(reason)
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current)
      autoTimerRef.current = null
    }
  }, [])

  // Clean up on unmount or game switch
  useEffect(() => {
    return () => {
      submittingRef.current = false
      autoRunningRef.current = false
      if (autoTimerRef.current !== null) {
        window.clearTimeout(autoTimerRef.current)
        autoTimerRef.current = null
      }
    }
  }, [game])

  const scheduleNextTick = useCallback(
    (delayMs: number) => {
      if (!autoRunningRef.current) return
      autoTimerRef.current = window.setTimeout(async () => {
        if (!autoRunningRef.current) return

        if (activeRoundRef.current) {
          scheduleNextTick(180)
          return
        }

        const liveBalance = walletStore.getState().balance
        const tickCap =
          maxStake !== undefined && Number.isFinite(maxStake)
            ? Math.max(safeMin, Math.min(maxStake, liveBalance))
            : Math.max(safeMin, liveBalance)
        const tickStake = clampBetStake(currentStakeRef.current, safeMin, tickCap)

        if (tickStake > liveBalance || liveBalance < safeMin) {
          stopAuto('Stopped: practice balance reached minimum.')
          return
        }

        const balanceBefore = liveBalance
        let outcome: { profit: number; won: boolean } | void = undefined

        try {
          if (onAutoTick) {
            outcome = await onAutoTick()
          } else if (onPlay) {
            onPlay(tickStake, 'auto')
          }
        } catch {
          stopAuto('Stopped: round interrupted.')
          return
        }

        if (!autoRunningRef.current) return

        const balanceAfter = walletStore.getState().balance
        const inferredDelta = round2(balanceAfter - balanceBefore)
        const roundProfit =
          outcome && typeof outcome.profit === 'number' ? outcome.profit : inferredDelta
        const roundWon =
          outcome && typeof outcome.won === 'boolean' ? outcome.won : roundProfit > 0

        roundsDoneRef.current += 1
        sessionProfitRef.current = round2(sessionProfitRef.current + roundProfit)
        setRoundsDone(roundsDoneRef.current)
        setSessionProfit(sessionProfitRef.current)

        let nextStake = baseStakeRef.current
        if (roundWon) {
          nextStake =
            onWinMode === 'increase' && onWinPct > 0
              ? round2(tickStake * (1 + onWinPct / 100))
              : baseStakeRef.current
        } else {
          nextStake =
            onLossMode === 'increase' && onLossPct > 0
              ? round2(tickStake * (1 + onLossPct / 100))
              : baseStakeRef.current
        }
        const postBalance = walletStore.getState().balance
        const nextCap =
          maxStake !== undefined && Number.isFinite(maxStake)
            ? Math.max(safeMin, Math.min(maxStake, postBalance))
            : Math.max(safeMin, postBalance)
        const boundedNext = clampBetStake(nextStake, safeMin, nextCap)
        currentStakeRef.current = boundedNext
        setStakeText(String(boundedNext))

        if (autoRounds > 0 && roundsDoneRef.current >= autoRounds) {
          stopAuto(`Completed ${autoRounds} auto rounds.`)
          return
        }
        if (stopOnProfit > 0 && sessionProfitRef.current >= stopOnProfit) {
          stopAuto(`Stop on profit reached (+${formatCredits(sessionProfitRef.current)}).`)
          return
        }
        if (stopOnLoss > 0 && sessionProfitRef.current <= -stopOnLoss) {
          stopAuto(`Stop on loss reached (${formatCredits(sessionProfitRef.current)}).`)
          return
        }

        scheduleNextTick(520)
      }, delayMs)
    },
    [
      autoRounds,
      maxStake,
      onAutoTick,
      onLossMode,
      onLossPct,
      onPlay,
      onWinMode,
      onWinPct,
      safeMin,
      stopAuto,
      stopOnLoss,
      stopOnProfit,
    ],
  )

  const startAuto = useCallback(() => {
    if (!supportsAuto || activeRoundRef.current || submittingRef.current) return
    const check = validateBetStake(stakeText, balance, safeMin, maxStake)
    if (!check.valid || check.value === null) return
    playSound('click')
    baseStakeRef.current = check.value
    currentStakeRef.current = check.value
    roundsDoneRef.current = 0
    sessionProfitRef.current = 0
    setRoundsDone(0)
    setSessionProfit(0)
    setStopReason('')
    autoRunningRef.current = true
    setAutoRunning(true)
    scheduleNextTick(40)
  }, [balance, maxStake, safeMin, scheduleNextTick, stakeText, supportsAuto])

  const handleTriggerPlay = useCallback(() => {
    if (activeRoundRef.current || submittingRef.current) return
    if (!onPlay) return
    const check = validateBetStake(stakeText, balance, safeMin, maxStake)
    if (!check.valid || check.value === null) return
    submittingRef.current = true
    try {
      playSound('click')
      onPlay(check.value, mode)
    } finally {
      queueMicrotask(() => {
        if (!activeRoundRef.current) {
          submittingRef.current = false
        }
      })
    }
  }, [balance, maxStake, mode, onPlay, safeMin, stakeText])

  const triggerPrimaryAction = useCallback(() => {
    if (activeRoundRef.current && onCashOut) {
      playSound('cashout')
      onCashOut()
      return
    }
    if (mode === 'auto' && supportsAuto) {
      if (autoRunningRef.current) {
        playSound('click')
        stopAuto('Auto-bet stopped.')
      } else {
        startAuto()
      }
      return
    }
    handleTriggerPlay()
  }, [handleTriggerPlay, mode, onCashOut, startAuto, stopAuto, supportsAuto])

  // Spacebar hotkey support (blocked during activeRound, editable elements, or open dialogs)
  useEffect(() => {
    if (!hotkeyEnabled || typeof window === 'undefined') return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
        return
      }
      if (event.code !== 'Space' && event.key !== ' ') return
      if (activeRoundRef.current || submittingRef.current) return
      if (isEditableElement(event.target)) return
      if (typeof document !== 'undefined' && document.querySelector?.('[role="dialog"]')) return
      const check = validateBetStake(stakeText, balance, safeMin, maxStake)
      if (!check.valid) return
      if (mode === 'manual' && !onPlay) return
      event.preventDefault()
      triggerPrimaryAction()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [balance, hotkeyEnabled, maxStake, mode, onPlay, safeMin, stakeText, triggerPrimaryAction])

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (mode === 'auto' && supportsAuto) {
        if (!autoRunningRef.current) startAuto()
      } else {
        handleTriggerPlay()
      }
    }
  }

  const canPlayManual = Boolean(onPlay) && !activeRound && validation.valid && validation.value !== null
  const canStartAuto = supportsAuto && !activeRound && validation.valid && validation.value !== null

  return (
    <section
      aria-label="Practice stake controls"
      className="flex w-full flex-col gap-3.5 rounded-2xl border border-[#2f4553] bg-[#213743] p-4 shadow-[0_12px_32px_rgba(0,0,0,0.34)] lg:w-[320px] lg:shrink-0"
    >
      {/* Stake Segmented Manual / Auto Toggle */}
      <div className="grid grid-cols-2 rounded-full bg-[#0f212e] p-1">
        <button
          type="button"
          disabled={activeRound}
          onClick={() => {
            if (autoRunning) stopAuto('Switched to Manual.')
            setMode('manual')
          }}
          className={`rounded-full py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
            mode === 'manual'
              ? 'bg-[#2f4553] text-white shadow-sm'
              : 'text-[#b1bad3] hover:text-white'
          }`}
        >
          Manual
        </button>
        <button
          type="button"
          disabled={!supportsAuto || activeRound}
          onClick={() => setMode('auto')}
          className={`rounded-full py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
            mode === 'auto'
              ? 'bg-[#2f4553] text-white shadow-sm'
              : 'text-[#b1bad3] hover:text-white'
          }`}
        >
          Auto
        </button>
      </div>

      {/* Practice Stake Input */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <label htmlFor={`stake-${game}`} className="font-semibold text-[#b1bad3]">
            Practice Stake
          </label>
          <span className="font-semibold text-[#7f94a8] tabular-nums">
            Available: <strong className="text-white">{formatCredits(balance)}</strong>
          </span>
        </div>

        <div
          className={`flex items-center overflow-hidden rounded-lg border bg-[#0f212e] focus-within:border-[#1475e1] ${
            validation.valid ? 'border-[#2f4553]' : 'border-[#ed4163]'
          }`}
        >
          <input
            id={`stake-${game}`}
            data-betdock-stake="true"
            type="number"
            min={safeMin}
            max={cap}
            step="any"
            disabled={locked}
            aria-invalid={!validation.valid}
            value={stakeText}
            onChange={(event) => {
              const next = event.target.value
              setStakeText(next)
              const parsed = Number(next)
              if (Number.isFinite(parsed) && parsed > 0) {
                currentStakeRef.current = parsed
              }
            }}
            onKeyDown={handleInputKeyDown}
            className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm font-bold text-white outline-none tabular-nums disabled:opacity-60"
          />
          <span className="pr-2 text-[11px] font-black text-[#ffce00]">GC</span>
          <div className="flex border-l border-[#2f4553] bg-[#213743]">
            <button
              type="button"
              disabled={locked || balance < safeMin}
              onClick={() => applyClampedStake(parsedOrFallback / 2)}
              className="px-2.5 py-2.5 text-xs font-bold text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white disabled:opacity-40"
            >
              ½
            </button>
            <button
              type="button"
              disabled={locked || balance < safeMin}
              onClick={() => applyClampedStake(parsedOrFallback * 2)}
              className="border-l border-[#2f4553] px-2.5 py-2.5 text-xs font-bold text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white disabled:opacity-40"
            >
              2×
            </button>
          </div>
        </div>

        {/* Min / Max / Quick chips */}
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {(
            [
              ['½', parsedOrFallback / 2],
              ['2×', parsedOrFallback * 2],
              ['Min', safeMin],
              ['Max', effectiveMax],
            ] as const
          ).map(([label, val]) => (
            <button
              key={label}
              type="button"
              disabled={locked || balance < safeMin}
              onClick={() => {
                playSound('chip')
                applyClampedStake(val)
              }}
              className="rounded-md border border-[#2f4553] bg-[#1a2c38] py-1.5 text-[11px] font-bold text-[#b1bad3] transition hover:border-[#405b6d] hover:bg-[#2f4553] hover:text-white disabled:opacity-40"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Auto-Bet Engine Controls */}
      {mode === 'auto' && supportsAuto && (
        <div className="space-y-3 rounded-xl border border-[#2f4553] bg-[#1a2c38] p-3">
          {/* Number of Rounds */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <label htmlFor={`auto-rounds-${game}`} className="font-semibold text-[#b1bad3]">
                Number of Rounds
              </label>
              <span className="inline-flex items-center gap-1 text-[#7f94a8]">
                {autoRounds === 0 ? (
                  <>
                    <InfinityIcon className="h-3 w-3" /> Unlimited
                  </>
                ) : (
                  `${autoRounds} rounds`
                )}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                id={`auto-rounds-${game}`}
                type="number"
                min={0}
                max={1000}
                disabled={autoRunning}
                value={autoRounds}
                onChange={(event) => setAutoRounds(Math.max(0, Math.floor(Number(event.target.value) || 0)))}
                className="min-w-0 flex-1 rounded-lg border border-[#2f4553] bg-[#0f212e] px-2.5 py-2 text-xs font-bold text-white outline-none focus:border-[#1475e1] tabular-nums"
              />
              {[0, 10, 25, 50].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={autoRunning}
                  onClick={() => setAutoRounds(preset)}
                  className={`rounded-md px-2 py-2 text-[11px] font-bold transition ${
                    autoRounds === preset
                      ? 'bg-[#2f4553] text-white'
                      : 'bg-[#0f212e] text-[#7f94a8] hover:text-white'
                  }`}
                >
                  {preset === 0 ? '∞' : preset}
                </button>
              ))}
            </div>
          </div>

          {/* On Win */}
          <div>
            <span className="mb-1 block text-[11px] font-semibold text-[#b1bad3]">On Win</span>
            <div className="flex items-center gap-1.5">
              <div className="grid shrink-0 grid-cols-2 rounded-lg bg-[#0f212e] p-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={autoRunning}
                  onClick={() => setOnWinMode('reset')}
                  className={`rounded-md px-2 py-1.5 font-bold ${
                    onWinMode === 'reset' ? 'bg-[#2f4553] text-white' : 'text-[#7f94a8]'
                  }`}
                >
                  Reset
                </button>
                <button
                  type="button"
                  disabled={autoRunning}
                  onClick={() => setOnWinMode('increase')}
                  className={`rounded-md px-2 py-1.5 font-bold ${
                    onWinMode === 'increase' ? 'bg-[#2f4553] text-white' : 'text-[#7f94a8]'
                  }`}
                >
                  Inc %
                </button>
              </div>
              <div className="flex flex-1 items-center rounded-lg border border-[#2f4553] bg-[#0f212e] px-2">
                <input
                  type="number"
                  min={0}
                  max={500}
                  disabled={autoRunning || onWinMode === 'reset'}
                  value={onWinPct}
                  onChange={(event) => setOnWinPct(Math.max(0, Number(event.target.value) || 0))}
                  aria-label="On win increase percentage"
                  className="w-full bg-transparent py-1.5 text-xs font-bold text-white outline-none tabular-nums disabled:opacity-40"
                />
                <span className="text-[11px] font-bold text-[#7f94a8]">%</span>
              </div>
            </div>
          </div>

          {/* On Loss */}
          <div>
            <span className="mb-1 block text-[11px] font-semibold text-[#b1bad3]">On Loss</span>
            <div className="flex items-center gap-1.5">
              <div className="grid shrink-0 grid-cols-2 rounded-lg bg-[#0f212e] p-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={autoRunning}
                  onClick={() => setOnLossMode('reset')}
                  className={`rounded-md px-2 py-1.5 font-bold ${
                    onLossMode === 'reset' ? 'bg-[#2f4553] text-white' : 'text-[#7f94a8]'
                  }`}
                >
                  Reset
                </button>
                <button
                  type="button"
                  disabled={autoRunning}
                  onClick={() => setOnLossMode('increase')}
                  className={`rounded-md px-2 py-1.5 font-bold ${
                    onLossMode === 'increase' ? 'bg-[#2f4553] text-white' : 'text-[#7f94a8]'
                  }`}
                >
                  Inc %
                </button>
              </div>
              <div className="flex flex-1 items-center rounded-lg border border-[#2f4553] bg-[#0f212e] px-2">
                <input
                  type="number"
                  min={0}
                  max={500}
                  disabled={autoRunning || onLossMode === 'reset'}
                  value={onLossPct}
                  onChange={(event) => setOnLossPct(Math.max(0, Number(event.target.value) || 0))}
                  aria-label="On loss increase percentage"
                  className="w-full bg-transparent py-1.5 text-xs font-bold text-white outline-none tabular-nums disabled:opacity-40"
                />
                <span className="text-[11px] font-bold text-[#7f94a8]">%</span>
              </div>
            </div>
          </div>

          {/* Stop on Profit / Stop on Loss */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={`stop-profit-${game}`} className="mb-1 block text-[11px] font-semibold text-[#b1bad3]">
                Stop on Profit
              </label>
              <div className="flex items-center rounded-lg border border-[#2f4553] bg-[#0f212e] px-2">
                <input
                  id={`stop-profit-${game}`}
                  type="number"
                  min={0}
                  disabled={autoRunning}
                  value={stopOnProfit}
                  onChange={(event) => setStopOnProfit(Math.max(0, Number(event.target.value) || 0))}
                  className="w-full bg-transparent py-1.5 text-xs font-bold text-white outline-none tabular-nums"
                />
                <span className="text-[10px] font-bold text-[#00e701]">GC</span>
              </div>
            </div>
            <div>
              <label htmlFor={`stop-loss-${game}`} className="mb-1 block text-[11px] font-semibold text-[#b1bad3]">
                Stop on Loss
              </label>
              <div className="flex items-center rounded-lg border border-[#2f4553] bg-[#0f212e] px-2">
                <input
                  id={`stop-loss-${game}`}
                  type="number"
                  min={0}
                  disabled={autoRunning}
                  value={stopOnLoss}
                  onChange={(event) => setStopOnLoss(Math.max(0, Number(event.target.value) || 0))}
                  className="w-full bg-transparent py-1.5 text-xs font-bold text-white outline-none tabular-nums"
                />
                <span className="text-[10px] font-bold text-[#ed4163]">GC</span>
              </div>
            </div>
          </div>

          {/* Live Auto Status */}
          {(autoRunning || roundsDone > 0 || stopReason) && (
            <div className="rounded-lg border border-[#2f4553] bg-[#0f212e] px-2.5 py-2 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[#7f94a8] tabular-nums">
                  Rounds: <strong className="text-white">{roundsDone}</strong>
                  {autoRounds > 0 ? ` / ${autoRounds}` : ' / ∞'}
                </span>
                <span
                  className={`font-bold tabular-nums ${
                    sessionProfit >= 0 ? 'text-[#00e701]' : 'text-[#ed4163]'
                  }`}
                >
                  {sessionProfit >= 0 ? '+' : ''}
                  {formatCredits(sessionProfit)}
                </span>
              </div>
              {stopReason && (
                <p className="mt-1 text-[10px] text-[#b1bad3]">{stopReason}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Game-Specific Controls Slot */}
      {children && (
        <div className="space-y-2.5 border-t border-[#2f4553] pt-3">{children}</div>
      )}

      {/* Primary CTA Button */}
      {mode === 'auto' && supportsAuto ? (
        <motion.button
          type="button"
          data-betdock-action="primary"
          disabled={!autoRunning && !canStartAuto}
          aria-disabled={!autoRunning && !canStartAuto}
          onClick={() => (autoRunning ? stopAuto('Auto-bet stopped.') : startAuto())}
          whileTap={reduced ? undefined : { scale: 0.98 }}
          className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3.5 text-sm font-extrabold transition ${
            autoRunning
              ? 'bg-[#ed4163] text-white shadow-[0_6px_20px_rgba(237,65,99,0.3)] hover:bg-[#f45373]'
              : 'stake-cta-primary'
          }`}
        >
          {autoRunning ? (
            <>
              <Square className="h-4 w-4 fill-current" />
              Stop Auto ({roundsDone}{autoRounds > 0 ? `/${autoRounds}` : ''})
            </>
          ) : (
            <>
              <Play className="h-4 w-4 fill-current" />
              Start Auto
            </>
          )}
        </motion.button>
      ) : (
        <motion.button
          type="button"
          data-betdock-action="primary"
          disabled={!canPlayManual}
          aria-disabled={!canPlayManual}
          onClick={handleTriggerPlay}
          whileTap={reduced ? undefined : { scale: 0.98 }}
          className="stake-cta-primary flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3.5 text-sm font-extrabold disabled:opacity-40"
        >
          <Zap className="h-4 w-4 fill-current" />
          Place Practice Stake
        </motion.button>
      )}

      {/* Cash Out CTA when activeRound */}
      {activeRound && onCashOut && (
        <motion.button
          type="button"
          onClick={() => {
            playSound('cashout')
            onCashOut()
          }}
          whileTap={reduced ? undefined : { scale: 0.98 }}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#ffce00]/60 bg-[#ffce00]/15 px-4 py-3 text-sm font-extrabold text-[#ffce00] transition hover:bg-[#ffce00]/25"
        >
          Collect Practice Return
        </motion.button>
      )}

      {/* Footer note & Space hotkey hint */}
      <div className="flex items-center justify-between pt-0.5 text-[10px] text-[#7f94a8]">
        <span>Practice credits only</span>
        {hotkeyEnabled && (
          <span className="inline-flex items-center gap-1">
            <Keyboard className="h-3 w-3" />
            Space to play
          </span>
        )}
      </div>
    </section>
  )
}
