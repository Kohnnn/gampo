import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import {
  ChevronDown,
  ChevronUp,
  Infinity as InfinityIcon,
  Keyboard,
  Minus,
  Play,
  Plus,
  Settings,
  Square,
  Zap,
} from 'lucide-react'
import { formatCredits, round2 } from '../core/format'
import { walletStore } from '../core/walletStore'
import { playSound } from '../core/audio'
import { triggerHaptic } from '../core/haptics'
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
  expectedMultiplier?: number
  turboMode?: boolean
  embedded?: boolean
  stake?: number
  onStakeChange?: (stake: number) => void
}

type AutoActionMode = 'reset' | 'increase'

interface QuickStakeChip {
  label: string
  amount: number
  isPct?: boolean
}

function formatCompactCredits(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  const abs = Math.abs(safe)
  const sign = safe < 0 ? '-' : ''
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2)}B GC`
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(2)}M GC`
  }
  return formatCredits(safe)
}

const DEFAULT_MOBILE_QUICK_STAKES: readonly QuickStakeChip[] = [
  { label: '10', amount: 10 },
  { label: '50', amount: 50 },
  { label: '250', amount: 250 },
  { label: '1K', amount: 1_000 },
]

function getStakeStep(current: number, minStake: number): number {
  if (current >= 10_000) return 1_000
  if (current >= 1_000) return 100
  if (current >= 100) return 25
  if (current >= 25) return 10
  if (current >= 10) return 5
  return Math.max(1, minStake)
}

function getHighRollerQuickStakes(balance: number, minStake: number, cap: number): QuickStakeChip[] {
  const rawChips: QuickStakeChip[] =
    balance >= 1_000_000
      ? [
          { label: '1K', amount: 1_000 },
          { label: '10K', amount: 10_000 },
          { label: '50K', amount: 50_000 },
          { label: '100K', amount: 100_000 },
          { label: '1%', amount: Math.max(minStake, Math.round(balance * 0.01)), isPct: true },
          { label: '5%', amount: Math.max(minStake, Math.round(balance * 0.05)), isPct: true },
        ]
      : balance >= 50_000
        ? [
            { label: '100', amount: 100 },
            { label: '1K', amount: 1_000 },
            { label: '5K', amount: 5_000 },
            { label: '25K', amount: 25_000 },
            { label: '1%', amount: Math.max(minStake, Math.round(balance * 0.01)), isPct: true },
            { label: '5%', amount: Math.max(minStake, Math.round(balance * 0.05)), isPct: true },
          ]
        : balance >= 5_000
          ? [
              { label: '10', amount: 10 },
              { label: '50', amount: 50 },
              { label: '250', amount: 250 },
              { label: '1K', amount: 1_000 },
            ]
          : [
              { label: '1', amount: 1 },
              { label: '5', amount: 5 },
              { label: '25', amount: 25 },
              { label: '100', amount: 100 },
            ]

  return rawChips.map((chip) => ({
    ...chip,
    amount: round2(Math.min(cap, Math.max(minStake, chip.amount))),
  }))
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
  expectedMultiplier,
  turboMode,
  embedded = false,
  stake: controlledStake,
  onStakeChange,
}: BetDockProps) {
  const balance = walletStore((s) => s.balance)
  const storeTurboMode = walletStore((s) => s.turboMode)
  const reduced = useReducedMotion()

  const effectiveTurbo = turboMode ?? storeTurboMode

  const [mode, setMode] = useState<'manual' | 'auto'>('manual')
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false)
  const [stake, setStake] = useState(() =>
    controlledStake !== undefined && Number.isFinite(controlledStake)
      ? Math.max(minStake, controlledStake)
      : Math.max(10, minStake),
  )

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

  const autoRunningRef = useRef(false)
  const autoTimerRef = useRef<number | null>(null)
  const baseStakeRef = useRef(stake)
  const currentStakeRef = useRef(stake)
  const roundsDoneRef = useRef(0)
  const sessionProfitRef = useRef(0)
  const activeRoundRef = useRef(activeRound)
  const turboRef = useRef(effectiveTurbo)

  useEffect(() => {
    activeRoundRef.current = activeRound
  }, [activeRound])

  useEffect(() => {
    turboRef.current = effectiveTurbo
  }, [effectiveTurbo])

  const cap = Math.max(minStake, maxStake ?? Math.max(minStake, balance))
  const safeStake = round2(
    Math.min(Math.max(minStake, Number.isFinite(stake) ? stake : minStake), cap),
  )
  const quickStakes = useMemo(
    () => getHighRollerQuickStakes(balance, minStake, cap),
    [balance, minStake, cap],
  )

  const showProfitOnWin =
    expectedMultiplier !== undefined && Number.isFinite(expectedMultiplier) && expectedMultiplier > 0
  const profitOnWin = showProfitOnWin
    ? Math.max(0, safeStake * (expectedMultiplier - 1))
    : 0

  const changeStake = useCallback(
    (nextValue: number) => {
      if (!Number.isFinite(nextValue)) {
        setStake(minStake)
        currentStakeRef.current = minStake
        onStakeChange?.(minStake)
        return
      }
      const clamped = round2(Math.min(Math.max(minStake, nextValue), cap))
      setStake(clamped)
      currentStakeRef.current = clamped
      onStakeChange?.(clamped)
    },
    [minStake, cap, onStakeChange],
  )

  useEffect(() => {
    if (controlledStake === undefined || !Number.isFinite(controlledStake)) return
    const clamped = round2(Math.min(Math.max(minStake, controlledStake), cap))
    setStake((prev) => (Math.abs(prev - clamped) < 0.001 ? prev : clamped))
    currentStakeRef.current = clamped
  }, [controlledStake, minStake, cap])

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
    setMobileOptionsOpen(false)
    return () => {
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

        // Wait if the previous round animation is still active
        if (activeRoundRef.current) {
          scheduleNextTick(turboRef.current ? 80 : 180)
          return
        }

        const liveBalance = walletStore.getState().balance
        const tickStake = round2(
          Math.min(
            Math.max(minStake, currentStakeRef.current),
            Math.max(minStake, maxStake ?? liveBalance),
          ),
        )

        if (tickStake > liveBalance || liveBalance < minStake) {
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
        const roundProfit = outcome && typeof outcome.profit === 'number'
          ? outcome.profit
          : inferredDelta
        const roundWon = outcome && typeof outcome.won === 'boolean'
          ? outcome.won
          : roundProfit > 0

        roundsDoneRef.current += 1
        sessionProfitRef.current = round2(sessionProfitRef.current + roundProfit)
        setRoundsDone(roundsDoneRef.current)
        setSessionProfit(sessionProfitRef.current)

        // Adjust stake for next round based on On Win / On Loss rules
        let nextStake = baseStakeRef.current
        if (roundWon) {
          nextStake = onWinMode === 'increase' && onWinPct > 0
            ? round2(tickStake * (1 + onWinPct / 100))
            : baseStakeRef.current
        } else {
          nextStake = onLossMode === 'increase' && onLossPct > 0
            ? round2(tickStake * (1 + onLossPct / 100))
            : baseStakeRef.current
        }
        const boundedNext = round2(
          Math.min(
            Math.max(minStake, nextStake),
            Math.max(minStake, maxStake ?? walletStore.getState().balance),
          ),
        )
        currentStakeRef.current = boundedNext
        setStake(boundedNext)

        // Stop conditions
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

        scheduleNextTick(turboRef.current ? 150 : 520)
      }, delayMs)
    },
    [
      autoRounds,
      maxStake,
      minStake,
      onAutoTick,
      onLossMode,
      onLossPct,
      onPlay,
      onWinMode,
      onWinPct,
      stopAuto,
      stopOnLoss,
      stopOnProfit,
    ],
  )

  const startAuto = useCallback(() => {
    if (!supportsAuto || safeStake > balance) return
    playSound('click')
    baseStakeRef.current = safeStake
    currentStakeRef.current = safeStake
    roundsDoneRef.current = 0
    sessionProfitRef.current = 0
    setRoundsDone(0)
    setSessionProfit(0)
    setStopReason('')
    autoRunningRef.current = true
    setAutoRunning(true)
    scheduleNextTick(40)
  }, [balance, safeStake, scheduleNextTick, supportsAuto])

  const triggerPrimaryAction = useCallback(() => {
    if (activeRound && onCashOut) {
      playSound('cashout')
      onCashOut()
      return
    }
    if (mode === 'auto' && supportsAuto) {
      if (autoRunningRef.current) {
        playSound('click')
        stopAuto('Auto rounds stopped.')
      } else {
        startAuto()
      }
      return
    }
    if (safeStake > balance || activeRound) return
    playSound('click')
    onPlay?.(safeStake, 'manual')
  }, [activeRound, balance, mode, onCashOut, onPlay, safeStake, startAuto, stopAuto, supportsAuto])

  // Spacebar hotkey support (only when focus is outside form fields)
  useEffect(() => {
    if (!hotkeyEnabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
        return
      }
      const target = event.target as HTMLElement | null
      if (target) {
        const tag = target.tagName
        if (
          tag === 'INPUT'
          || tag === 'TEXTAREA'
          || tag === 'SELECT'
          || tag === 'BUTTON'
          || target.isContentEditable
        ) {
          return
        }
      }
      // Don't fire if a modal dialog is open
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      triggerPrimaryAction()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hotkeyEnabled, triggerPrimaryAction])

  const canPlayManual = safeStake <= balance && !activeRound
  const canStartAuto = supportsAuto && safeStake <= balance
  const stepUp = getStakeStep(safeStake, minStake)
  const stepDown = getStakeStep(Math.max(minStake, safeStake - 0.01), minStake)
  const mobileQuickStakes = useMemo(
    () =>
      quickStakes.length > 0
        ? quickStakes
        : DEFAULT_MOBILE_QUICK_STAKES.map((chip) => ({
            ...chip,
            amount: round2(Math.max(minStake, chip.amount)),
          })),
    [quickStakes, minStake],
  )
  const showActiveMidRoundChildren = Boolean(children && activeRound)

  const containerClass = embedded
    ? `flex w-full flex-col border-t border-[var(--border)] bg-[var(--bg-surface)]/96 backdrop-blur-md pb-[max(0.5rem,env(safe-area-inset-bottom))] md:bg-[var(--bg-surface)] md:backdrop-blur-none md:pb-0 lg:w-[300px] lg:shrink-0 lg:gap-3 lg:border-r lg:border-t-0 lg:p-4 ${
        mobileOptionsOpen ? 'max-h-[76dvh] overflow-y-auto md:max-h-none md:overflow-visible' : ''
      }`
    : `gampo-glass sticky bottom-0 z-30 flex w-full flex-col rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]/96 backdrop-blur-md pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_12px_32px_rgba(0,0,0,0.34)] md:static md:z-auto md:bg-[var(--bg-surface)] md:backdrop-blur-none md:pb-0 lg:w-[300px] lg:shrink-0 lg:gap-3.5 lg:p-4 ${
        mobileOptionsOpen ? 'max-h-[76dvh] overflow-y-auto md:max-h-none md:overflow-visible' : ''
      }`

  return (
    <section aria-label="Practice stake controls" className={containerClass}>
      {/* Thumb-First Mobile/Tablet Action-Top Cockpit (< lg only; desktop lg+ unchanged) */}
      <div
        data-mobile-thumb-cockpit="bet-dock"
        className={`order-2 flex flex-col gap-2 px-2.5 pt-2 md:px-4 md:py-3 lg:hidden ${
          mobileOptionsOpen
            ? 'sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--bg-surface)]/96 pb-2 backdrop-blur-md md:static md:bg-[var(--bg-surface)] md:pb-3'
            : ''
        }`}
      >
        {/* Row 1: Compact Stake Stepper (− | [numeric stake GC] | + | ½ | 2×) + ⚙ Controls Toggle */}
        <div className="flex items-center gap-1.5">
          <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-input)] focus-within:border-[var(--accent-secondary)]">
            <button
              type="button"
              disabled={autoRunning || safeStake <= minStake}
              aria-label="Decrease practice stake"
              onClick={() => {
                triggerHaptic('tap')
                playSound('chip')
                changeStake(Math.max(minStake, round2(safeStake - stepDown)))
              }}
              className="grid h-9 w-7 shrink-0 place-items-center border-r border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-surface-hover)] disabled:opacity-35"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <input
              type="number"
              inputMode="decimal"
              min={minStake}
              max={cap}
              step="any"
              disabled={autoRunning}
              aria-label="Practice stake amount"
              value={stake}
              onChange={(event) => changeStake(Number(event.target.value))}
              className="h-9 min-w-0 flex-1 bg-transparent px-1.5 text-center text-xs font-extrabold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-60"
            />
            <span className="shrink-0 pr-1 text-[10px] font-black text-[var(--accent-gold)]">GC</span>
            <button
              type="button"
              disabled={autoRunning || safeStake >= cap}
              aria-label="Increase practice stake"
              onClick={() => {
                triggerHaptic('tap')
                playSound('chip')
                changeStake(round2(safeStake + stepUp))
              }}
              className="grid h-9 w-7 shrink-0 place-items-center border-l border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-surface-hover)] disabled:opacity-35"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={autoRunning}
              aria-label="Halve practice stake"
              onClick={() => {
                triggerHaptic('tap')
                playSound('chip')
                changeStake(Math.max(minStake, round2(safeStake / 2)))
              }}
              className="grid h-9 w-7 shrink-0 place-items-center border-l border-[var(--border)] bg-[var(--bg-panel)] text-[11px] font-extrabold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              ½
            </button>
            <button
              type="button"
              disabled={autoRunning}
              aria-label="Double practice stake"
              onClick={() => {
                triggerHaptic('tap')
                playSound('chip')
                changeStake(round2(safeStake * 2))
              }}
              className="grid h-9 w-7 shrink-0 place-items-center border-l border-[var(--border)] bg-[var(--bg-panel)] text-[11px] font-extrabold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              2×
            </button>
          </div>

          <button
            type="button"
            aria-expanded={mobileOptionsOpen}
            aria-controls={`betdock-drawer-${game}`}
            onClick={() => {
              triggerHaptic('tap')
              playSound('click')
              setMobileOptionsOpen((prev) => !prev)
            }}
            className={`relative inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-extrabold transition ${
              mobileOptionsOpen
                ? 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings className="h-3.5 w-3.5 shrink-0" />
            <span>Controls</span>
            {mobileOptionsOpen ? (
              <ChevronUp className="h-3 w-3 shrink-0" />
            ) : (
              <ChevronDown className="h-3 w-3 shrink-0" />
            )}
            {mode === 'auto' && supportsAuto && (
              <span
                aria-label={autoRunning ? 'Auto mode running' : 'Auto mode selected'}
                className={`absolute -right-1 -top-1 flex h-3.5 items-center rounded-full border border-[var(--bg-surface)] px-1 text-[8px] font-black uppercase leading-none ${
                  autoRunning
                    ? 'bg-[var(--accent-primary)] text-[#071a12]'
                    : 'bg-[var(--accent-gold)] text-[#1a1304]'
                }`}
              >
                A
              </span>
            )}
          </button>
        </div>

        {/* Row 2: Giant Full-Width Primary Thumb Action Button (min-h-[46px]) */}
        {activeRound && onCashOut ? (
          <motion.button
            type="button"
            onClick={() => {
              triggerHaptic('tap')
              playSound('cashout')
              onCashOut()
            }}
            whileTap={reduced ? undefined : { scale: 0.98 }}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-[var(--accent-gold)]/80 bg-gradient-to-r from-[#ffce00] to-[#f5b400] px-4 py-2.5 text-sm font-black text-[#120e02] shadow-[0_6px_22px_rgba(255,206,0,0.34)] transition hover:brightness-105"
          >
            <Zap className="h-4 w-4 fill-current" />
            Cash Out
          </motion.button>
        ) : mode === 'auto' && supportsAuto ? (
          <motion.button
            type="button"
            disabled={!autoRunning && !canStartAuto}
            onClick={() => {
              triggerHaptic('tap')
              if (autoRunning) {
                stopAuto('Auto rounds stopped.')
              } else {
                startAuto()
              }
            }}
            whileTap={reduced ? undefined : { scale: 0.98 }}
            className={`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-extrabold transition ${
              autoRunning
                ? 'bg-[var(--accent-danger)] text-white shadow-[0_6px_20px_rgba(237,65,99,0.3)] hover:brightness-110'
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
            disabled={!canPlayManual}
            onClick={() => {
              triggerHaptic('tap')
              playSound('click')
              onPlay?.(safeStake, 'manual')
            }}
            whileTap={reduced ? undefined : { scale: 0.98 }}
            className="stake-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-extrabold"
          >
            <Zap className="h-4 w-4 fill-current" />
            Place Practice Stake
          </motion.button>
        )}
      </div>

      {/* Expandable Mobile Controls Drawer (collapsed by default on < lg; lg:contents restores exact desktop flow) */}
      <div
        id={`betdock-drawer-${game}`}
        className={`${
          mobileOptionsOpen
            ? 'order-3 flex flex-col gap-3 px-2.5 pt-2.5 pb-1 md:px-4 md:py-3'
            : 'hidden'
        } lg:contents`}
      >
        {/* Compact Segmented Manual / Auto Toggle */}
        <div className="grid grid-cols-2 rounded-full bg-[var(--bg-canvas)] p-1">
          <button
            type="button"
            onClick={() => {
              if (autoRunning) stopAuto('Switched to Manual.')
              setMode('manual')
            }}
            className={`rounded-full py-1.5 text-xs font-bold transition ${
              mode === 'manual'
                ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Manual
          </button>
          <button
            type="button"
            disabled={!supportsAuto}
            onClick={() => setMode('auto')}
            className={`rounded-full py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
              mode === 'auto'
                ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Auto
          </button>
        </div>

        {/* Practice Stake Input (Desktop input always mounted in DOM for readDockStake; compact mobile drawer shows balance + Max + Quick Stakes) */}
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)] lg:hidden">
              Quick Stakes
            </span>
            <label
              htmlFor={`stake-${game}`}
              className="hidden font-semibold text-[var(--text-secondary)] lg:inline"
            >
              Practice Stake
            </label>
            <span className="inline-flex min-w-0 items-center gap-1 font-semibold text-[var(--text-muted)] tabular-nums">
              <strong
                title={formatCredits(balance)}
                className="truncate text-[var(--text-primary)]"
              >
                {formatCompactCredits(balance)}
              </strong>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                disabled={autoRunning}
                onClick={() => {
                  triggerHaptic('tap')
                  playSound('chip')
                  changeStake(cap)
                }}
                className="shrink-0 font-bold text-[var(--text-secondary)] transition hover:text-[var(--accent-primary)] disabled:opacity-40"
              >
                Max
              </button>
            </span>
          </div>

          <div className="hidden items-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-input)] focus-within:border-[var(--accent-secondary)] lg:flex">
            <input
              id={`stake-${game}`}
              type="number"
              inputMode="decimal"
              min={minStake}
              max={cap}
              step="any"
              disabled={autoRunning}
              value={stake}
              onChange={(event) => changeStake(Number(event.target.value))}
              className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm font-bold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-60"
            />
            <span className="pr-2 text-[11px] font-black text-[var(--accent-gold)]">GC</span>
            <div className="flex border-l border-[var(--border)] bg-[var(--bg-panel)]">
              <button
                type="button"
                disabled={autoRunning}
                onClick={() => {
                  playSound('chip')
                  changeStake(Math.max(minStake, round2(safeStake / 2)))
                }}
                className="px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                ½
              </button>
              <button
                type="button"
                disabled={autoRunning}
                onClick={() => {
                  playSound('chip')
                  changeStake(round2(safeStake * 2))
                }}
                className="border-l border-[var(--border)] px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                2×
              </button>
            </div>
          </div>

          {/* Mobile/Tablet Quick Stake Chips (10/50/250/1K or VIP High-Roller Chips when drawer is open) */}
          <div
            data-mobile-quick-stakes="bet-dock"
            role="group"
            aria-label="Quick practice stake chips"
            className={`grid w-full gap-1.5 lg:hidden ${
              mobileQuickStakes.length === 6 ? 'grid-cols-6' : 'grid-cols-4'
            }`}
          >
            {mobileQuickStakes.map((chip) => {
              const isSelected = Math.abs(safeStake - chip.amount) < 0.01
              const disabled = autoRunning || chip.amount > balance
              return (
                <button
                  key={`mobile-${chip.label}`}
                  type="button"
                  disabled={disabled}
                  title={`Set practice stake to ${formatCredits(chip.amount)}`}
                  aria-label={`Quick stake ${chip.label} (${formatCredits(chip.amount)})`}
                  onClick={() => {
                    triggerHaptic('tap')
                    playSound('chip')
                    changeStake(chip.amount)
                  }}
                  className={`min-w-0 truncate rounded-md border px-1.5 py-1.5 text-[11px] font-black leading-tight tabular-nums transition disabled:cursor-not-allowed disabled:opacity-35 ${
                    isSelected
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)] shadow-[0_0_10px_rgba(255,206,0,0.2)]'
                      : chip.isPct
                        ? 'border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)] hover:border-[var(--accent-primary)]/70 hover:bg-[var(--accent-primary)]/20'
                        : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/55 hover:text-[var(--text-primary)]'
                  }`}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>

          {/* Adaptive Quick-Stake Strip (Desktop lg+, always rendered with fixed height so crossing balance thresholds causes 0px shift) */}
          <div
            data-high-roller-quick-stakes="bet-dock"
            role="group"
            aria-label="Quick practice stake presets"
            className={`mt-1.5 hidden h-6 w-full gap-1 lg:grid ${
              quickStakes.length === 6 ? 'grid-cols-6' : 'grid-cols-4'
            }`}
          >
            {quickStakes.map((chip) => {
              const isSelected = Math.abs(safeStake - chip.amount) < 0.01
              const disabled = autoRunning || chip.amount > balance
              return (
                <button
                  key={chip.label}
                  type="button"
                  disabled={disabled}
                  title={`Set practice stake to ${formatCredits(chip.amount)}`}
                  aria-label={`Quick stake ${chip.label} (${formatCredits(chip.amount)})`}
                  onClick={() => {
                    playSound('chip')
                    changeStake(chip.amount)
                  }}
                  className={`h-6 min-w-0 truncate rounded-md border px-1 text-[10px] font-black leading-tight tabular-nums transition disabled:cursor-not-allowed disabled:opacity-35 ${
                    isSelected
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)] shadow-[0_0_10px_rgba(255,206,0,0.2)]'
                      : chip.isPct
                        ? 'border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)] hover:border-[var(--accent-primary)]/70 hover:bg-[var(--accent-primary)]/20'
                        : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/55 hover:text-[var(--text-primary)]'
                  }`}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Profit on Win Read-Only Display (when expectedMultiplier is provided) */}
        {showProfitOnWin && (
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">Profit on Win</span>
              <span className="font-bold text-[var(--text-muted)] tabular-nums">
                {expectedMultiplier.toFixed(2)}×
              </span>
            </div>
            <div
              aria-label={`Profit on win ${profitOnWin.toFixed(2)} GC`}
              title={formatCredits(profitOnWin)}
              className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2"
            >
              <span className="truncate text-sm font-extrabold text-[var(--accent-primary)] tabular-nums">
                {profitOnWin >= 1_000_000 ? formatCompactCredits(profitOnWin) : `${profitOnWin.toFixed(2)} GC`}
              </span>
              <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Est. Net
              </span>
            </div>
          </div>
        )}

        {/* Auto-Bet Engine Controls */}
        {mode === 'auto' && supportsAuto && (
          <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
            {/* Number of Rounds */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <label htmlFor={`auto-rounds-${game}`} className="font-semibold text-[var(--text-secondary)]">
                  Number of Rounds
                </label>
                <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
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
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-bold text-[var(--text-primary)] outline-none focus:border-[var(--accent-secondary)] tabular-nums"
                />
                {[0, 10, 25, 50].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={autoRunning}
                    onClick={() => setAutoRounds(preset)}
                    className={`rounded-md px-2 py-1.5 text-[11px] font-bold transition ${
                      autoRounds === preset
                        ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                        : 'bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {preset === 0 ? '∞' : preset}
                  </button>
                ))}
              </div>
            </div>

            {/* On Win */}
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">On Win</span>
              <div className="flex items-center gap-1.5">
                <div className="grid shrink-0 grid-cols-2 rounded-lg bg-[var(--bg-input)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    disabled={autoRunning}
                    onClick={() => setOnWinMode('reset')}
                    className={`rounded-md px-2 py-1 font-bold ${
                      onWinMode === 'reset' ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    disabled={autoRunning}
                    onClick={() => setOnWinMode('increase')}
                    className={`rounded-md px-2 py-1 font-bold ${
                      onWinMode === 'increase' ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    Inc %
                  </button>
                </div>
                <div className="flex flex-1 items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2">
                  <input
                    type="number"
                    min={0}
                    max={500}
                    disabled={autoRunning || onWinMode === 'reset'}
                    value={onWinPct}
                    onChange={(event) => setOnWinPct(Math.max(0, Number(event.target.value) || 0))}
                    aria-label="On win increase percentage"
                    className="w-full bg-transparent py-1 text-xs font-bold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-40"
                  />
                  <span className="text-[11px] font-bold text-[var(--text-muted)]">%</span>
                </div>
              </div>
            </div>

            {/* On Loss */}
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">On Loss</span>
              <div className="flex items-center gap-1.5">
                <div className="grid shrink-0 grid-cols-2 rounded-lg bg-[var(--bg-input)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    disabled={autoRunning}
                    onClick={() => setOnLossMode('reset')}
                    className={`rounded-md px-2 py-1 font-bold ${
                      onLossMode === 'reset' ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    disabled={autoRunning}
                    onClick={() => setOnLossMode('increase')}
                    className={`rounded-md px-2 py-1 font-bold ${
                      onLossMode === 'increase' ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    Inc %
                  </button>
                </div>
                <div className="flex flex-1 items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2">
                  <input
                    type="number"
                    min={0}
                    max={500}
                    disabled={autoRunning || onLossMode === 'reset'}
                    value={onLossPct}
                    onChange={(event) => setOnLossPct(Math.max(0, Number(event.target.value) || 0))}
                    aria-label="On loss increase percentage"
                    className="w-full bg-transparent py-1 text-xs font-bold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-40"
                  />
                  <span className="text-[11px] font-bold text-[var(--text-muted)]">%</span>
                </div>
              </div>
            </div>

            {/* Stop on Profit / Stop on Loss */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={`stop-profit-${game}`} className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">
                  Stop on Profit
                </label>
                <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2">
                  <input
                    id={`stop-profit-${game}`}
                    type="number"
                    min={0}
                    disabled={autoRunning}
                    value={stopOnProfit}
                    onChange={(event) => setStopOnProfit(Math.max(0, Number(event.target.value) || 0))}
                    className="w-full bg-transparent py-1 text-xs font-bold text-[var(--text-primary)] outline-none tabular-nums"
                  />
                  <span className="text-[10px] font-bold text-[var(--accent-primary)]">GC</span>
                </div>
              </div>
              <div>
                <label htmlFor={`stop-loss-${game}`} className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">
                  Stop on Loss
                </label>
                <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2">
                  <input
                    id={`stop-loss-${game}`}
                    type="number"
                    min={0}
                    disabled={autoRunning}
                    value={stopOnLoss}
                    onChange={(event) => setStopOnLoss(Math.max(0, Number(event.target.value) || 0))}
                    className="w-full bg-transparent py-1 text-xs font-bold text-[var(--text-primary)] outline-none tabular-nums"
                  />
                  <span className="text-[10px] font-bold text-[var(--accent-danger)]">GC</span>
                </div>
              </div>
            </div>

            {/* Live Auto Status (fixed height so Start/Stop Auto never shifts the CTA button) */}
            <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-2 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)] tabular-nums">
                  Rounds: <strong className="text-[var(--text-primary)]">{roundsDone}</strong>
                  {autoRounds > 0 ? ` / ${autoRounds}` : ' / ∞'}
                </span>
                <span
                  title={formatCredits(sessionProfit)}
                  className={`font-bold tabular-nums ${
                    sessionProfit >= 0 ? 'text-[var(--accent-primary)]' : 'text-[var(--accent-danger)]'
                  }`}
                >
                  {sessionProfit >= 0 ? '+' : ''}
                  {formatCompactCredits(sessionProfit)}
                </span>
              </div>
              <p className="mt-1 h-4 truncate text-[10px] text-[var(--text-secondary)]">
                {stopReason || (autoRunning ? 'Running auto rounds…' : 'Ready to start')}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Game-Specific Controls Slot (Immediately above mobile action bar during activeRound, inside drawer when expanded, always visible on lg+) */}
      {children && (
        <div
          data-active-round-controls={showActiveMidRoundChildren ? 'true' : undefined}
          className={`space-y-2.5 lg:order-none lg:block lg:max-h-none lg:overflow-visible lg:border-b-0 lg:border-t lg:border-[var(--border)] lg:bg-transparent lg:px-0 lg:py-0 lg:pt-2.5 ${
            showActiveMidRoundChildren
              ? 'order-1 max-h-[44dvh] overflow-y-auto border-b border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 py-2 md:max-h-none md:overflow-visible md:px-4 md:py-2.5'
              : mobileOptionsOpen
                ? 'order-4 border-t border-[var(--border)] px-2.5 pt-2.5 pb-2 md:px-4 md:pb-3'
                : 'hidden'
          }`}
        >
          {children}
        </div>
      )}

      {/* Desktop Primary CTA Button (single fixed-height slot on lg+; swaps cleanly in-place for Cash Out with 0px shift; < lg uses Thumb-First Action-Top Cockpit above) */}
      {mode === 'auto' && supportsAuto ? (
        <motion.button
          type="button"
          disabled={!autoRunning && !canStartAuto}
          onClick={() => (autoRunning ? stopAuto('Auto rounds stopped.') : startAuto())}
          whileTap={reduced ? undefined : { scale: 0.98 }}
          className={`hidden min-h-[44px] w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-extrabold transition lg:flex ${
            autoRunning
              ? 'bg-[var(--accent-danger)] text-white shadow-[0_6px_20px_rgba(237,65,99,0.3)] hover:brightness-110'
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
      ) : activeRound && onCashOut ? (
        <motion.button
          type="button"
          onClick={() => {
            playSound('cashout')
            onCashOut()
          }}
          whileTap={reduced ? undefined : { scale: 0.98 }}
          className="hidden min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 px-4 py-3 text-sm font-extrabold text-[var(--accent-gold)] shadow-[0_0_18px_rgba(245,166,35,0.2)] transition hover:bg-[var(--accent-gold)]/25 lg:flex"
        >
          Collect Practice Return
        </motion.button>
      ) : (
        <motion.button
          type="button"
          disabled={!canPlayManual}
          onClick={() => {
            playSound('click')
            onPlay?.(safeStake, 'manual')
          }}
          whileTap={reduced ? undefined : { scale: 0.98 }}
          className="stake-cta-primary hidden min-h-[44px] w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-extrabold lg:flex"
        >
          <Zap className="h-4 w-4 fill-current" />
          Place Practice Stake
        </motion.button>
      )}

      {/* Footer note & Space hotkey hint (lg+ always; on < lg shown inside expanded controls drawer) */}
      <div
        className={`${
          mobileOptionsOpen
            ? 'order-5 flex items-center justify-between px-2.5 pt-1 pb-1 text-[10px] text-[var(--text-muted)] md:px-4 md:pb-3'
            : 'hidden'
        } lg:order-none lg:mt-auto lg:flex lg:items-center lg:justify-between lg:px-0 lg:pb-0 lg:pt-1 lg:text-[10px] lg:text-[var(--text-muted)]`}
      >
        <span className="inline-flex items-center gap-1">
          {effectiveTurbo && (
            <span className="rounded bg-[var(--accent-gold)]/15 px-1.5 py-0.5 font-bold text-[var(--accent-gold)]">
              Turbo
            </span>
          )}
          <span>Practice credits only</span>
        </span>
        {hotkeyEnabled && (
          <span className="inline-flex items-center gap-1">
            <Keyboard className="h-3 w-3" />
            Space
          </span>
        )}
      </div>
    </section>
  )
}
