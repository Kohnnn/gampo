import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Flame,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import {
  STRATEGY_PRESETS,
  clampStrategyStake,
  createAutoStrategyState,
  getStopReasonLabel,
  nextStrategyBet,
  recordStrategyResult,
  shouldStopStrategy,
  type AutoStrategyConfig,
  type AutoStrategyState,
  type AutoStrategyStopReason,
  type StrategyPreset,
} from '../core/autoStrategy'
import { playSound } from '../core/audio'
import { formatCredits, round2 } from '../core/format'
import { walletStore } from '../core/walletStore'

export interface StrategyOutcomeEvent {
  id: number
  won: boolean
  profit: number
}

export interface AutoStrategyPanelProps {
  game?: string
  currentStake?: number
  onApplyStake?: (nextStake: number) => void
  lastOutcome?: StrategyOutcomeEvent | null
  onTriggerRound?: () => boolean | void
  isBusy?: boolean
  onStopAuto?: () => void
  autoRunHint?: string
  onConfigChange?: (state: AutoStrategyState) => void
}

function StrategyPnlSparkline({ history, pnl }: { history: readonly number[]; pnl: number }) {
  const uid = useId().replace(/:/g, '')
  const width = 280
  const height = 74
  const padX = 8
  const padY = 10

  const series = history.length >= 2 ? history : [0, pnl]
  const minVal = Math.min(0, ...series)
  const maxVal = Math.max(0, ...series)
  const rawSpan = maxVal - minVal
  const span = rawSpan < 1 ? 2 : rawSpan
  const domainMin = rawSpan < 1 ? -1 : minVal
  const domainMax = rawSpan < 1 ? 1 : maxVal

  const toY = (v: number) =>
    padY + (1 - (v - domainMin) / (domainMax - domainMin || span)) * (height - padY * 2)

  const coords = series.map((value, idx) => ({
    x:
      series.length <= 1
        ? width - padX
        : padX + (idx / (series.length - 1)) * (width - padX * 2),
    y: toY(value),
  }))

  const zeroY = toY(0)
  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(' ')
  const areaPath =
    coords.length >= 2
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} L${coords[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`
      : ''

  const lastPt = coords[coords.length - 1] ?? { x: width - padX, y: zeroY }
  const positive = pnl >= 0
  const dotColor = positive ? '#00e701' : '#ed4163'

  return (
    <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[#08121b] p-2.5">
      <div className="mb-1 flex items-center justify-between text-[10px] font-bold tabular-nums">
        <span className="uppercase tracking-wider text-[var(--text-muted)]">
          Session P&amp;L Curve
        </span>
        <span className={positive ? 'text-[#00e701]' : 'text-[#ed4163]'}>
          Peak {maxVal >= 0 ? '+' : ''}
          {maxVal.toFixed(2)} · Low {minVal.toFixed(2)} GC
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[74px] w-full overflow-visible"
        role="img"
        aria-label={`Strategy P&L sparkline, current net ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} GC`}
      >
        <defs>
          <clipPath id={`above-zero-${uid}`}>
            <rect x="0" y="0" width={width} height={Math.max(0, zeroY)} />
          </clipPath>
          <clipPath id={`below-zero-${uid}`}>
            <rect x="0" y={zeroY} width={width} height={Math.max(0, height - zeroY)} />
          </clipPath>
          <linearGradient id={`green-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#00e701" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#00e701" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id={`red-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ed4163" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#ed4163" stopOpacity="0.36" />
          </linearGradient>
        </defs>

        {/* Dashed zero baseline */}
        <line
          x1={padX}
          y1={zeroY}
          x2={width - padX}
          y2={zeroY}
          stroke="rgba(148, 163, 184, 0.42)"
          strokeWidth="1"
          strokeDasharray="3 3"
        />

        {/* Green region above 0 */}
        <g clipPath={`url(#above-zero-${uid})`}>
          {areaPath && <path d={areaPath} fill={`url(#green-fill-${uid})`} />}
          <path
            d={linePath}
            fill="none"
            stroke="#00e701"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Red region below 0 */}
        <g clipPath={`url(#below-zero-${uid})`}>
          {areaPath && <path d={areaPath} fill={`url(#red-fill-${uid})`} />}
          <path
            d={linePath}
            fill="none"
            stroke="#ed4163"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Live tip dot */}
        <circle cx={lastPt.x} cy={lastPt.y} r="5.5" fill={dotColor} fillOpacity="0.26" />
        <circle cx={lastPt.x} cy={lastPt.y} r="3" fill={dotColor} />
      </svg>
    </div>
  )
}

export function AutoStrategyPanel({
  game = 'game',
  currentStake = 10,
  onApplyStake,
  lastOutcome = null,
  onTriggerRound,
  isBusy = false,
  onStopAuto,
  autoRunHint,
  onConfigChange,
}: AutoStrategyPanelProps) {
  const balance = walletStore((s) => s.balance)
  const turboMode = walletStore((s) => s.turboMode)

  const [open, setOpen] = useState(false)
  const [preset, setPreset] = useState<StrategyPreset>('flat')
  const [baseBet, setBaseBet] = useState<number>(() => Math.max(1, round2(currentStake || 10)))
  const [onWinPct, setOnWinPct] = useState<number>(0)
  const [onLossPct, setOnLossPct] = useState<number>(100)
  const [stopOnProfit, setStopOnProfit] = useState<number>(0)
  const [stopOnLoss, setStopOnLoss] = useState<number>(0)
  const [maxBets, setMaxBets] = useState<number>(0)
  const [autoRunning, setAutoRunning] = useState(false)
  const [statusReason, setStatusReason] = useState<AutoStrategyStopReason>(null)

  const config: AutoStrategyConfig = useMemo(
    () => ({
      preset,
      baseBet: Math.max(1, round2(baseBet || 1)),
      onWinPct: preset === 'custom' ? onWinPct : undefined,
      onLossPct: preset === 'custom' ? onLossPct : undefined,
      stopOnProfit: stopOnProfit > 0 ? stopOnProfit : undefined,
      stopOnLoss: stopOnLoss > 0 ? stopOnLoss : undefined,
      maxBets: maxBets > 0 ? maxBets : undefined,
    }),
    [preset, baseBet, onWinPct, onLossPct, stopOnProfit, stopOnLoss, maxBets],
  )

  const [strategyState, setStrategyState] = useState<AutoStrategyState>(() =>
    createAutoStrategyState(config),
  )

  const stateRef = useRef(strategyState)
  const configRef = useRef(config)
  const autoRunningRef = useRef(autoRunning)
  const lastOutcomeIdRef = useRef<number>(lastOutcome?.id ?? 0)
  const pendingTriggerRef = useRef(false)
  const triggerTimerRef = useRef<number | null>(null)
  const onApplyStakeRef = useRef(onApplyStake)
  const onTriggerRoundRef = useRef(onTriggerRound)
  const onStopAutoRef = useRef(onStopAuto)

  stateRef.current = strategyState
  configRef.current = config
  autoRunningRef.current = autoRunning
  onApplyStakeRef.current = onApplyStake
  onTriggerRoundRef.current = onTriggerRound
  onStopAutoRef.current = onStopAuto

  useEffect(() => {
    onConfigChange?.(strategyState)
  }, [strategyState, onConfigChange])

  // Keep fresh strategy currentBet aligned with baseBet before the first bet is recorded
  useEffect(() => {
    setStrategyState((prev) => {
      if (prev.bets > 0) return prev
      const fresh = createAutoStrategyState(config)
      return fresh
    })
  }, [config])

  const clearScheduledTrigger = useCallback(() => {
    pendingTriggerRef.current = false
    if (triggerTimerRef.current !== null) {
      window.clearTimeout(triggerTimerRef.current)
      triggerTimerRef.current = null
    }
  }, [])

  const stopStrategyRun = useCallback(
    (reason: AutoStrategyStopReason = null) => {
      clearScheduledTrigger()
      autoRunningRef.current = false
      setAutoRunning(false)
      if (reason !== null) setStatusReason(reason)
      onStopAutoRef.current?.()
    },
    [clearScheduledTrigger],
  )

  useEffect(() => {
    return () => {
      if (triggerTimerRef.current !== null) {
        window.clearTimeout(triggerTimerRef.current)
        triggerTimerRef.current = null
      }
    }
  }, [])

  // Process settled rounds whenever lastOutcome.id increments
  useEffect(() => {
    if (!lastOutcome || lastOutcome.id <= lastOutcomeIdRef.current) return
    lastOutcomeIdRef.current = lastOutcome.id

    const activeConfig = configRef.current
    const nextState = recordStrategyResult(stateRef.current, activeConfig, {
      won: lastOutcome.won,
      profit: lastOutcome.profit,
    })
    stateRef.current = nextState
    setStrategyState(nextState)

    const liveBalance = walletStore.getState().balance
    if (shouldStopStrategy(nextState, activeConfig)) {
      stopStrategyRun(nextState.stopReason)
      return
    }

    const rawNext = nextStrategyBet(nextState, activeConfig)
    const clampedNext = clampStrategyStake(rawNext, liveBalance, 1)
    if (clampedNext <= 0 || liveBalance < 1) {
      stopStrategyRun('insufficient-balance')
      return
    }

    onApplyStakeRef.current?.(clampedNext)

    if (autoRunningRef.current && onTriggerRoundRef.current) {
      pendingTriggerRef.current = true
    }
  }, [lastOutcome, stopStrategyRun])

  // Fire next auto-run round cleanly once game is no longer busy
  useEffect(() => {
    if (!autoRunning || isBusy || !pendingTriggerRef.current) return undefined
    if (!onTriggerRoundRef.current) return undefined
    if (shouldStopStrategy(stateRef.current, configRef.current)) {
      stopStrategyRun(stateRef.current.stopReason)
      return undefined
    }

    const delayMs = turboMode ? 220 : 480
    triggerTimerRef.current = window.setTimeout(() => {
      triggerTimerRef.current = null
      if (!autoRunningRef.current || !pendingTriggerRef.current) return
      pendingTriggerRef.current = false

      const liveBalance = walletStore.getState().balance
      const desired = nextStrategyBet(stateRef.current, configRef.current)
      const clamped = clampStrategyStake(desired, liveBalance, 1)
      if (clamped <= 0 || liveBalance < clamped) {
        stopStrategyRun('insufficient-balance')
        return
      }
      onApplyStakeRef.current?.(clamped)
      const triggered = onTriggerRoundRef.current?.()
      if (triggered === false) {
        stopStrategyRun('insufficient-balance')
      }
    }, delayMs)

    return () => {
      if (triggerTimerRef.current !== null) {
        window.clearTimeout(triggerTimerRef.current)
        triggerTimerRef.current = null
      }
    }
  }, [autoRunning, isBusy, strategyState.bets, turboMode, stopStrategyRun])

  const handleToggleAutoRun = () => {
    playSound('click')
    if (autoRunning) {
      stopStrategyRun(null)
      return
    }

    const liveBalance = walletStore.getState().balance
    let activeState = stateRef.current
    if (shouldStopStrategy(activeState, config)) {
      activeState = createAutoStrategyState(config)
      stateRef.current = activeState
      setStrategyState(activeState)
    }

    const rawNext = nextStrategyBet(activeState, config)
    const clamped = clampStrategyStake(rawNext || config.baseBet, liveBalance, 1)
    if (clamped <= 0 || liveBalance < 1) {
      setStatusReason('insufficient-balance')
      return
    }

    setStatusReason(null)
    onApplyStake?.(clamped)
    autoRunningRef.current = true
    setAutoRunning(true)
    pendingTriggerRef.current = true
  }

  const handleApplyNextStakeNow = () => {
    playSound('chip')
    const liveBalance = walletStore.getState().balance
    const target = strategyState.stopped ? config.baseBet : strategyState.currentBet
    const clamped = clampStrategyStake(target, liveBalance, 1)
    if (clamped <= 0) {
      setStatusReason('insufficient-balance')
      return
    }
    setStatusReason(null)
    onApplyStake?.(clamped)
  }

  const handleResetSession = () => {
    playSound('click')
    stopStrategyRun(null)
    setStatusReason(null)
    const fresh = createAutoStrategyState(config)
    stateRef.current = fresh
    setStrategyState(fresh)
    const clamped = clampStrategyStake(config.baseBet, walletStore.getState().balance, 1)
    if (clamped > 0) onApplyStake?.(clamped)
  }

  const handleSelectPreset = (nextPreset: StrategyPreset) => {
    if (autoRunning) return
    playSound('click')
    setPreset(nextPreset)
    setStatusReason(null)
    const nextCfg: AutoStrategyConfig = { ...config, preset: nextPreset }
    const fresh = createAutoStrategyState(nextCfg)
    stateRef.current = fresh
    setStrategyState(fresh)
  }

  const activePresetMeta =
    STRATEGY_PRESETS.find((item) => item.id === preset) ?? STRATEGY_PRESETS[0]
  const nextStakePreview = clampStrategyStake(
    strategyState.stopped ? config.baseBet : strategyState.currentBet,
    balance,
    1,
  )
  const winRatePct =
    strategyState.bets > 0 ? Math.round((strategyState.wins / strategyState.bets) * 100) : 0
  const streakLabel =
    strategyState.streak > 0
      ? `+${strategyState.streak}W`
      : strategyState.lossStreak > 0
        ? `-${strategyState.lossStreak}L`
        : '0'
  const stopLabel = getStopReasonLabel(statusReason ?? strategyState.stopReason)

  return (
    <section
      className="mt-4 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/95 shadow-[0_12px_32px_rgba(0,0,0,0.3)]"
      data-auto-strategy={game}
      aria-label="Auto-Strategy Engine"
    >
      {/* Sleek Always-Visible Strategy Drawer Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4">
        <button
          type="button"
          onClick={() => {
            playSound('click')
            setOpen((v) => !v)
          }}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span
            className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border ${
              autoRunning
                ? 'border-[#00e701]/65 bg-[#00e701]/18 text-[#00e701]'
                : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--accent-gold)]'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-black tracking-wide text-[var(--text-primary)] uppercase">
                Auto-Strategy Engine
              </span>
              <span className="rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--text-secondary)]">
                {activePresetMeta.shortLabel}
              </span>
              {autoRunning && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#00e701]/55 bg-[#00e701]/15 px-2 py-0.5 text-[10px] font-black text-[#00e701]">
                  <span className="h-1.5 w-1.5 animate-ping rounded-full bg-[#00e701]" />
                  RUNNING
                </span>
              )}
              {!autoRunning && stopLabel && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/55 bg-amber-500/15 px-2 py-0.5 text-[10px] font-black text-amber-200">
                  <ShieldAlert className="h-3 w-3" />
                  {stopLabel}
                </span>
              )}
            </div>
            <p className="truncate text-[10px] text-[var(--text-muted)]">
              Live stake sync · Next {formatCredits(nextStakePreview)} · {strategyState.bets} bets
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-black tabular-nums ${
              strategyState.pnl >= 0
                ? 'border-[#00e701]/40 bg-[#00e701]/12 text-[#00e701]'
                : 'border-[#ed4163]/45 bg-[#ed4163]/14 text-[#ff7d97]'
            }`}
          >
            {strategyState.pnl >= 0 ? (
              <TrendingUp className="h-3 w-3" />
            ) : (
              <TrendingDown className="h-3 w-3" />
            )}
            {strategyState.pnl >= 0 ? '+' : ''}
            {strategyState.pnl.toFixed(2)} GC
          </span>

          {onTriggerRound && (
            <button
              type="button"
              onClick={handleToggleAutoRun}
              disabled={!autoRunning && balance < 1}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-black transition active:scale-[0.98] disabled:opacity-40 ${
                autoRunning
                  ? 'bg-[#ed4163] text-white shadow-[0_0_14px_rgba(237,65,99,0.35)] hover:brightness-110'
                  : 'bg-[#00e701] text-[#04180b] shadow-[0_0_14px_rgba(0,231,1,0.28)] hover:brightness-110'
              }`}
            >
              {autoRunning ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3 fill-current" />
                  <span>Auto-Run</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              playSound('click')
              setOpen((v) => !v)
            }}
            aria-label={open ? 'Collapse strategy engine' : 'Expand strategy engine'}
            className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
          >
            {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Expanded Strategy Configuration & Live Telemetry Panel */}
      {open && (
        <div className="space-y-3 border-t border-[var(--border)]/80 bg-[var(--bg-canvas)]/55 p-3.5 sm:p-4">
          {/* 5 Preset Pills */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[10px]">
              <span className="font-black uppercase tracking-wider text-[var(--text-muted)]">
                Progression Preset
              </span>
              <span className="text-[var(--text-secondary)]">{activePresetMeta.description}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STRATEGY_PRESETS.map((item) => {
                const selected = preset === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={autoRunning}
                    onClick={() => handleSelectPreset(item.id)}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      selected
                        ? 'border-[#00e701]/70 bg-[#00e701]/18 text-[#00e701] shadow-[0_0_12px_rgba(0,231,1,0.16)]'
                        : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:border-white/25 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Numeric Inputs Grid */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="block rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2 text-[10px]">
              <span className="flex items-center justify-between font-bold text-[var(--text-secondary)]">
                <span>Base Stake (GC)</span>
                <button
                  type="button"
                  disabled={autoRunning}
                  onClick={() => setBaseBet(Math.max(1, round2(currentStake || 10)))}
                  className="text-[9px] font-black text-[var(--accent-gold)] hover:underline disabled:opacity-40"
                >
                  Sync {currentStake}
                </button>
              </span>
              <input
                type="number"
                min={1}
                step="any"
                disabled={autoRunning}
                value={baseBet}
                onChange={(e) => setBaseBet(Math.max(1, Number(e.target.value) || 1))}
                className="mt-1 w-full rounded bg-[var(--bg-input)] px-2 py-1 text-xs font-extrabold text-[var(--text-primary)] outline-none tabular-nums focus:ring-1 focus:ring-[var(--accent-secondary)] disabled:opacity-50"
              />
            </label>

            <label className="block rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2 text-[10px]">
              <span className="block font-bold text-[var(--text-secondary)]">
                Stop-On-Profit (GC)
              </span>
              <input
                type="number"
                min={0}
                step="any"
                disabled={autoRunning}
                value={stopOnProfit}
                onChange={(e) => setStopOnProfit(Math.max(0, Number(e.target.value) || 0))}
                placeholder="0 = off"
                className="mt-1 w-full rounded bg-[var(--bg-input)] px-2 py-1 text-xs font-extrabold text-[#00e701] outline-none tabular-nums focus:ring-1 focus:ring-[#00e701] disabled:opacity-50"
              />
            </label>

            <label className="block rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2 text-[10px]">
              <span className="block font-bold text-[var(--text-secondary)]">
                Stop-On-Loss (GC)
              </span>
              <input
                type="number"
                min={0}
                step="any"
                disabled={autoRunning}
                value={stopOnLoss}
                onChange={(e) => setStopOnLoss(Math.max(0, Number(e.target.value) || 0))}
                placeholder="0 = off"
                className="mt-1 w-full rounded bg-[var(--bg-input)] px-2 py-1 text-xs font-extrabold text-[#ff7d97] outline-none tabular-nums focus:ring-1 focus:ring-[#ed4163] disabled:opacity-50"
              />
            </label>

            <label className="block rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2 text-[10px]">
              <span className="block font-bold text-[var(--text-secondary)]">Max Bets</span>
              <input
                type="number"
                min={0}
                max={500}
                step={1}
                disabled={autoRunning}
                value={maxBets}
                onChange={(e) => setMaxBets(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                placeholder="0 = ∞"
                className="mt-1 w-full rounded bg-[var(--bg-input)] px-2 py-1 text-xs font-extrabold text-[var(--text-primary)] outline-none tabular-nums focus:ring-1 focus:ring-[var(--accent-secondary)] disabled:opacity-50"
              />
            </label>
          </div>

          {/* Custom On-Win % / On-Loss % Controls */}
          {preset === 'custom' && (
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-sky-400/30 bg-sky-500/8 p-2.5">
              <label className="block text-[10px]">
                <span className="block font-bold text-emerald-300">On-Win Adjust (%)</span>
                <input
                  type="number"
                  min={-90}
                  max={500}
                  step={5}
                  disabled={autoRunning}
                  value={onWinPct}
                  onChange={(e) => setOnWinPct(Number(e.target.value) || 0)}
                  className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 text-xs font-extrabold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-50"
                />
              </label>
              <label className="block text-[10px]">
                <span className="block font-bold text-rose-300">On-Loss Adjust (%)</span>
                <input
                  type="number"
                  min={-90}
                  max={500}
                  step={5}
                  disabled={autoRunning}
                  value={onLossPct}
                  onChange={(e) => setOnLossPct(Number(e.target.value) || 0)}
                  className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 text-xs font-extrabold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-50"
                />
              </label>
            </div>
          )}

          {/* Live Session Telemetry Strip + SVG P&L Sparkline */}
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_220px]">
            <StrategyPnlSparkline history={strategyState.history} pnl={strategyState.pnl} />

            <div className="grid grid-cols-2 gap-1.5 text-[11px] tabular-nums">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-2">
                <span className="block text-[9px] font-bold uppercase text-[var(--text-muted)]">
                  Live Net P&amp;L
                </span>
                <strong
                  className={`mt-0.5 block text-xs font-black ${
                    strategyState.pnl >= 0 ? 'text-[#00e701]' : 'text-[#ff7d97]'
                  }`}
                >
                  {strategyState.pnl >= 0 ? '+' : ''}
                  {strategyState.pnl.toFixed(2)} GC
                </strong>
              </div>

              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-2">
                <span className="block text-[9px] font-bold uppercase text-[var(--text-muted)]">
                  Next Stake
                </span>
                <strong className="mt-0.5 block text-xs font-black text-[var(--accent-gold)]">
                  {formatCredits(nextStakePreview)}
                </strong>
              </div>

              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-2">
                <span className="block text-[9px] font-bold uppercase text-[var(--text-muted)]">
                  Wins / Losses
                </span>
                <strong className="mt-0.5 block text-xs font-black text-[var(--text-primary)]">
                  <span className="text-[#00e701]">{strategyState.wins}W</span> /{' '}
                  <span className="text-[#ff7d97]">{strategyState.losses}L</span>{' '}
                  <span className="text-[10px] text-[var(--text-muted)]">({winRatePct}%)</span>
                </strong>
              </div>

              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-2">
                <span className="flex items-center gap-1 text-[9px] font-bold uppercase text-[var(--text-muted)]">
                  <Flame className="h-2.5 w-2.5 text-amber-400" />
                  Streak · Bets
                </span>
                <strong className="mt-0.5 block text-xs font-black text-[var(--text-primary)]">
                  <span
                    className={
                      strategyState.streak > 0
                        ? 'text-[#00e701]'
                        : strategyState.lossStreak > 0
                          ? 'text-[#ff7d97]'
                          : 'text-[var(--text-secondary)]'
                    }
                  >
                    {streakLabel}
                  </span>{' '}
                  · {strategyState.bets}
                  {maxBets > 0 ? `/${maxBets}` : ''}
                </strong>
              </div>
            </div>
          </div>

          {/* Action Bar: Auto-Run Start/Stop + Apply Next Stake + Reset + Status */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              {onTriggerRound && (
                <button
                  type="button"
                  onClick={handleToggleAutoRun}
                  disabled={!autoRunning && balance < 1}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black transition active:scale-[0.98] disabled:opacity-40 ${
                    autoRunning
                      ? 'bg-[#ed4163] text-white shadow-[0_6px_18px_rgba(237,65,99,0.34)] hover:brightness-110'
                      : 'bg-[#00e701] text-[#04180b] shadow-[0_6px_18px_rgba(0,231,1,0.28)] hover:brightness-110'
                  }`}
                >
                  {autoRunning ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      Stop Auto-Run Strategy
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Start Auto-Run Strategy
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={autoRunning || nextStakePreview <= 0}
                onClick={handleApplyNextStakeNow}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/12 px-3 py-2 text-xs font-extrabold text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/22 disabled:opacity-40"
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                Apply Next Stake ({formatCredits(nextStakePreview)})
              </button>

              <button
                type="button"
                onClick={handleResetSession}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>

            <div className="text-[10px] font-semibold text-[var(--text-muted)]">
              {stopLabel ? (
                <span className="font-bold text-amber-300">Stopped: {stopLabel}</span>
              ) : autoRunHint ? (
                <span>{autoRunHint}</span>
              ) : (
                <span>Virtual practice credits · Live stake {formatCredits(currentStake)}</span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
