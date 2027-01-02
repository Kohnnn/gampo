import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Flame, Music2, Zap } from 'lucide-react'
import {
  PixiPlinkoBoard,
  getPlinkoMultipliers,
  plinkoHeatHex,
  type PixiPlinkoBoardHandle,
  type PlinkoDropPayload,
  type PlinkoRisk,
  type PlinkoRows,
} from '../../engines/showcase/PixiPlinkoBoard'
import { BigWinOverlay, GameWorkspace, AutoStrategyPanel } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { pentatonicRateForStep, playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

const RISKS: readonly PlinkoRisk[] = ['low', 'medium', 'high']
const ROW_OPTIONS: readonly PlinkoRows[] = [8, 9, 10, 11, 12, 13, 14, 15, 16]
const BALL_BURSTS = [1, 5, 10] as const

type RecentPill = {
  id: string
  multiplier: number
  colorHex: string
  bucket: number
  totalBuckets: number
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function formatPillMultiplier(mult: number): string {
  if (mult >= 100) return `${mult}×`
  if (Number.isInteger(mult)) return `${mult}×`
  return `${mult}×`
}

export function PlinkoGame() {
  const boardRef = useRef<PixiPlinkoBoardHandle>(null)
  const [risk, setRisk] = useState<PlinkoRisk>('medium')
  const [rows, setRows] = useState<PlinkoRows>(12)
  const [balls, setBalls] = useState<(typeof BALL_BURSTS)[number]>(1)
  const [inFlight, setInFlight] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [recentPills, setRecentPills] = useState<RecentPill[]>([])
  const [bucketHits, setBucketHits] = useState<Record<number, number>>({})
  const [lastLanded, setLastLanded] = useState<{ bucket: number; seq: number; multiplier: number } | null>(null)
  const [activePegRow, setActivePegRow] = useState<number | null>(null)
  const [barrageAlert, setBarrageAlert] = useState<string | null>(null)
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(null)

  const lastStakeRef = useRef(10)
  const strategyStakeRef = useRef(10)
  const outcomeSeqRef = useRef(0)
  const dropSeqRef = useRef(0)
  const landingSeqRef = useRef(0)
  const lastHarmonicMsRef = useRef(0)
  const pegRowResetTimerRef = useRef<number | null>(null)
  const alertTimerRef = useRef<number | null>(null)
  const dropBatchesRef = useRef<
    Map<string, { remaining: number; stake: number; payout: number }>
  >(new Map())
  const burstTimersRef = useRef<number[]>([])

  const handleApplyStrategyStake = useCallback((nextStake: number) => {
    const safe = round2(Math.max(1, nextStake))
    strategyStakeRef.current = safe
    lastStakeRef.current = safe
    setStrategyStake(safe)
  }, [])
  const autoPendingRef = useRef<{
    ids: Set<string>
    stake: number
    payout: number
    resolve: (res: { profit: number; won: boolean }) => void
  } | null>(null)

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(97, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  const multipliers = useMemo(
    () => getPlinkoMultipliers(rows, risk).map((m) => oddsPayoutMultiplier(m, 0.97, oddsMode)),
    [rows, risk, oddsMode],
  )
  const maxMultiplier = useMemo(() => Math.max(...multipliers), [multipliers])

  // Reset bucket heat-trail when board geometry/risk changes
  useEffect(() => {
    setBucketHits({})
    setLastLanded(null)
  }, [rows, risk])

  useEffect(() => {
    return () => {
      burstTimersRef.current.forEach((id) => window.clearTimeout(id))
      burstTimersRef.current = []
      if (pegRowResetTimerRef.current !== null) {
        window.clearTimeout(pegRowResetTimerRef.current)
      }
      if (alertTimerRef.current !== null) {
        window.clearTimeout(alertTimerRef.current)
      }
    }
  }, [])

  const showAlert = useCallback((msg: string) => {
    setBarrageAlert(msg)
    if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current)
    alertTimerRef.current = window.setTimeout(() => {
      setBarrageAlert(null)
      alertTimerRef.current = null
    }, 2400)
  }, [])

  // Rising pentatonic harmonic overtone + peg ripple visual pulse as balls descend rows
  const handlePegHit = useCallback(
    (row: number, col: number) => {
      const now = performance.now()
      const minGapMs = turboMode ? 48 : 38
      if (now - lastHarmonicMsRef.current >= minGapMs) {
        lastHarmonicMsRef.current = now
        const rowCols = row + 3
        const pan = rowCols > 1 ? ((col / (rowCols - 1)) - 0.5) * 0.7 : 0
        // Crisp pentatonic pitch ladder climbing harmoniously as balls descend deeper rows
        const scaleStep = Math.min(10, Math.round((row / Math.max(1, rows - 1)) * 10))
        const harmonicRate = pentatonicRateForStep(scaleStep)
        playSound('minesReveal', {
          step: scaleStep,
          rate: harmonicRate,
          pan,
          volumeScale: 0.22,
        })
      }

      setActivePegRow(row)
      if (pegRowResetTimerRef.current !== null) {
        window.clearTimeout(pegRowResetTimerRef.current)
      }
      pegRowResetTimerRef.current = window.setTimeout(() => {
        setActivePegRow(null)
        pegRowResetTimerRef.current = null
      }, 280)
    },
    [rows, turboMode],
  )

  const launchDrop = useCallback(
    (amount: number, trackAuto?: boolean, ballCountOverride?: (typeof BALL_BURSTS)[number]): string[] | null => {
      const count = ballCountOverride ?? balls
      const totalStake = round2(amount * count)
      const liveBalance = useWalletStore.getState().balance
      if (totalStake > liveBalance) {
        playSound('lose', { volumeScale: 0.35 })
        showAlert(`Need ${formatCredits(totalStake)} for ${count}-ball barrage`)
        return null
      }
      if (!placeStake(totalStake, 'plinko')) return null

      lastStakeRef.current = amount
      strategyStakeRef.current = amount
      setStrategyStake(amount)
      const currentMults = getPlinkoMultipliers(rows, risk).map((m) =>
        oddsPayoutMultiplier(m, 0.97, oddsMode),
      )
      const droppedIds: string[] = []
      const staggerMs = turboMode ? 45 : 95
      const batch = { remaining: count, stake: totalStake, payout: 0 }

      setInFlight((c) => c + count)
      playSound('chip', { rate: count >= 10 ? 1.18 : count >= 5 ? 1.08 : 1 })
      triggerHaptic('spinKick')

      for (let b = 0; b < count; b += 1) {
        const seq = ++dropSeqRef.current
        const id = `plinko-ball-${Date.now()}-${seq}`
        droppedIds.push(id)
        dropBatchesRef.current.set(id, batch)

        // True unbiased binomial left/right path (every peg is 50/50 via nextFloat)
        const directions: Array<0 | 1> = Array.from({ length: rows }, (_, r) =>
          nextFloat(`plinko:${risk}:${rows}:${seq}:r${r}`) < 0.5 ? 0 : 1,
        )
        const bucket = directions.reduce<number>((sum, d) => sum + d, 0)
        const multiplier = currentMults[bucket] ?? 0.2

        const payload: PlinkoDropPayload = {
          id,
          directions,
          bucket,
          multiplier,
          stake: amount,
        }

        if (b === 0) {
          boardRef.current?.dropBall(payload)
        } else {
          const timerId = window.setTimeout(() => {
            boardRef.current?.dropBall(payload)
          }, b * staggerMs)
          burstTimersRef.current.push(timerId)
        }
      }

      if (trackAuto) {
        return droppedIds
      }
      return droppedIds
    },
    [balls, oddsMode, placeStake, risk, rows, showAlert, turboMode],
  )

  const onPlay = useCallback(
    (amount: number) => {
      // Non-blocking: clicking Bet repeatedly drops simultaneous overlapping barrages!
      launchDrop(amount, false)
    },
    [launchDrop],
  )

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake('plinko', lastStakeRef.current))
  }, true)

  const onAutoTick = useCallback(async () => {
    const amount = readDockStake('plinko', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      const ids = launchDrop(amount, true)
      if (!ids || ids.length === 0) {
        resolve({ profit: 0, won: false })
        return
      }
      autoPendingRef.current = {
        ids: new Set(ids),
        stake: round2(amount * ids.length),
        payout: 0,
        resolve,
      }
    })
  }, [launchDrop])

  const onBallLanded = useCallback(
    (payload: PlinkoDropPayload) => {
      setInFlight((count) => Math.max(0, count - 1))

      const payout = round2(payload.stake * payload.multiplier)
      creditReturn(payout, 'plinko', {
        risk,
        rows,
        bucket: payload.bucket,
        multiplier: payload.multiplier,
      })

      const totalBuckets = rows + 1
      const edgeDist = Math.abs(payload.bucket - (totalBuckets - 1) / 2)
      const bucketStep = Math.min(8, Math.round(edgeDist))
      playSound('plinkoBucket', { step: bucketStep })
      if (payload.multiplier >= getBigWinThreshold('plinko')) {
        setBigWin({ amount: payout, multiplier: payload.multiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else if (payload.multiplier >= 2) {
        playSound('win')
        triggerHaptic('win')
      }

      const colorHex = plinkoHeatHex(payload.bucket, totalBuckets)

      landingSeqRef.current += 1
      setLastLanded({
        bucket: payload.bucket,
        seq: landingSeqRef.current,
        multiplier: payload.multiplier,
      })
      setBucketHits((prev) => ({
        ...prev,
        [payload.bucket]: (prev[payload.bucket] ?? 0) + 1,
      }))

      setRecentPills((prev) =>
        [
          {
            id: payload.id,
            multiplier: payload.multiplier,
            colorHex,
            bucket: payload.bucket,
            totalBuckets,
          },
          ...prev,
        ].slice(0, 7),
      )

      const receipt = nextRoll('plinko')
      const result: BetResult = {
        id: `plinko-${receipt.nonce}-${payload.id}`,
        game: 'plinko',
        stake: payload.stake,
        payout,
        net: round2(payout - payload.stake),
        multiplier: payload.multiplier,
        won: payout >= payload.stake,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { risk, rows, bucket: payload.bucket },
      }
      setResults((current) => [result, ...current].slice(0, 12))

      const pending = autoPendingRef.current
      if (pending && pending.ids.has(payload.id)) {
        pending.ids.delete(payload.id)
        pending.payout = round2(pending.payout + payout)
        if (pending.ids.size === 0) {
          autoPendingRef.current = null
          const net = round2(pending.payout - pending.stake)
          pending.resolve({ profit: net, won: net >= 0 })
        }
      }

      const batch = dropBatchesRef.current.get(payload.id)
      if (batch) {
        dropBatchesRef.current.delete(payload.id)
        batch.payout = round2(batch.payout + payout)
        batch.remaining -= 1
        if (batch.remaining <= 0) {
          const batchNet = round2(batch.payout - batch.stake)
          outcomeSeqRef.current += 1
          setLastOutcome({
            id: outcomeSeqRef.current,
            won: batchNet >= 0,
            profit: batchNet,
          })
        }
      }
    },
    [creditReturn, risk, rows],
  )

  const triggerStrategyRound = useCallback(() => {
    return Boolean(launchDrop(strategyStakeRef.current, false))
  }, [launchDrop])

  const lockBoardConfig = inFlight > 0
  const barrageCost = round2(strategyStake * balls)
  const totalBucketDrops = useMemo(
    () => Object.values(bucketHits).reduce((sum, n) => sum + n, 0),
    [bucketHits],
  )
  const maxBucketHit = useMemo(
    () => Math.max(1, ...Object.values(bucketHits)),
    [bucketHits],
  )

  const dockChildren = (
    <div className="space-y-3">
      {/* Risk Segmented Control */}
      <div>
        <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Risk</span>
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
          {RISKS.map((item) => (
            <button
              key={item}
              type="button"
              disabled={lockBoardConfig}
              onClick={() => {
                playSound('click')
                setRisk(item)
              }}
              className={`rounded-md py-1.5 text-xs font-bold capitalize transition ${
                risk === item
                  ? 'bg-[var(--bg-surface)] text-white shadow-sm ring-1 ring-white/10'
                  : 'text-[var(--text-secondary)] hover:text-white'
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {/* Rows Selector (8-16) */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold">
          <label htmlFor="plinko-rows-select" className="text-[var(--text-secondary)]">
            Rows
          </label>
          <span className="tabular-nums text-[var(--text-muted)]">
            {rows} rows · {rows + 1} buckets
          </span>
        </div>
        <select
          id="plinko-rows-select"
          value={rows}
          disabled={lockBoardConfig}
          onChange={(event) => {
            playSound('click')
            setRows(Number(event.target.value) as PlinkoRows)
          }}
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-bold text-white outline-none transition focus:border-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {ROW_OPTIONS.map((count) => (
            <option key={count} value={count}>
              {count}
            </option>
          ))}
        </select>
        <input
          type="range"
          min={8}
          max={16}
          step={1}
          value={rows}
          disabled={lockBoardConfig}
          aria-label="Plinko rows slider"
          onChange={(event) => setRows(Number(event.target.value) as PlinkoRows)}
          className="mt-2 h-1.5 w-full cursor-pointer accent-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-45"
        />
      </div>

      {/* Multi-Ball Rapid Barrage Selector (1 | 5 | 10 Balls) */}
      <div className="relative space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
            <Zap className="h-3.5 w-3.5 text-amber-300" />
            <span>Rapid Barrage</span>
          </span>
          <span
            className={`font-extrabold tabular-nums ${
              barrageCost > balance ? 'text-rose-400' : 'text-[var(--text-muted)]'
            }`}
          >
            {formatCredits(barrageCost)}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Plinko ball barrage count">
          {BALL_BURSTS.map((count) => {
            const cost = round2(strategyStake * count)
            const affordable = cost <= balance
            return (
              <button
                key={count}
                type="button"
                aria-pressed={balls === count}
                onClick={() => {
                  playSound('click')
                  setBalls(count)
                }}
                className={`flex flex-col items-center justify-center rounded-lg border py-1.5 text-xs font-extrabold tabular-nums transition ${
                  balls === count
                    ? 'border-[var(--accent-primary)]/80 bg-[var(--accent-primary)]/16 text-[var(--accent-primary)] shadow-[0_0_12px_rgba(0,231,1,0.18)]'
                    : affordable
                      ? 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                      : 'border-rose-500/25 bg-[var(--bg-input)]/60 text-slate-500'
                }`}
              >
                <span>{count} {count === 1 ? 'Ball' : 'Balls'}</span>
              </button>
            )
          })}
        </div>

        {/* 1-Click Instant Barrage Fire Buttons */}
        <div className="grid grid-cols-2 gap-1.5">
          {([5, 10] as const).map((burst) => {
            const stakeNow = readDockStake('plinko', strategyStake)
            const cost = round2(stakeNow * burst)
            const disabled = cost > balance
            return (
              <button
                key={`fire-${burst}`}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setBalls(burst)
                  launchDrop(stakeNow, false, burst)
                }}
                className="rounded-lg border border-amber-400/35 bg-amber-400/10 py-1.5 text-[10.5px] font-black uppercase tracking-wide text-amber-200 transition hover:border-amber-300/70 hover:bg-amber-400/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Fire {burst}× Cascade
              </button>
            )
          })}
        </div>

        {barrageAlert && (
          <p
            role="alert"
            className="pointer-events-none absolute -top-7 right-0 z-20 whitespace-nowrap rounded-md border border-rose-500/60 bg-[#2a0914]/95 px-2.5 py-0.5 text-[10.5px] font-bold text-rose-200 shadow-lg"
          >
            {barrageAlert}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[11px]">
        <span className="text-[var(--text-muted)]">Max Payout</span>
        <span className="font-extrabold tabular-nums text-[var(--accent-gold)]">
          {maxMultiplier.toLocaleString()}×
        </span>
      </div>

      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
          {oddsCfg.shortLabel} Odds
        </span>
        <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
          {effectiveRtpPct.toFixed(1)}% RTP
        </span>
      </div>
    </div>
  )

  return (
    <GameWorkspace
      game="plinko"
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      expectedMultiplier={maxMultiplier}
      results={results}
      activeRound={false}
      stake={strategyStake}
      onStakeChange={handleApplyStrategyStake}
      betDockChildren={dockChildren}
    >
      <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-2.5">
        {/* Top Harmonic Scale + In-Flight Barrage Telemetry Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/80 px-3 py-1.5">
          <div className="flex items-center gap-2 text-[11px] font-extrabold text-[var(--text-secondary)]">
            <Music2
              className={`h-3.5 w-3.5 transition-colors ${
                activePegRow !== null ? 'text-[#00e701]' : 'text-[var(--text-muted)]'
              }`}
            />
            <span>Pentatonic Peg Harmonics</span>
            {/* Live Harmonic Row Ripple Bars */}
            <div aria-hidden="true" className="hidden items-end gap-0.5 sm:flex">
              {Array.from({ length: Math.min(rows, 12) }, (_, idx) => {
                const scaledActive =
                  activePegRow !== null
                    ? Math.round((activePegRow / Math.max(1, rows - 1)) * (Math.min(rows, 12) - 1))
                    : -1
                const lit = scaledActive === idx
                const near = scaledActive >= 0 && Math.abs(scaledActive - idx) === 1
                return (
                  <span
                    key={idx}
                    className={`w-1 rounded-full transition-all duration-100 ${
                      lit
                        ? 'h-3.5 bg-[#00e701] shadow-[0_0_8px_#00e701]'
                        : near
                          ? 'h-2.5 bg-cyan-400/75'
                          : 'h-1.5 bg-white/15'
                    }`}
                  />
                )
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-black tabular-nums">
            {inFlight > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/15 px-2.5 py-0.5 text-amber-200">
                <Zap className={`h-3 w-3 ${reducedMotion ? '' : 'animate-pulse'}`} />
                <span>{inFlight} In Flight</span>
              </span>
            )}
            <span className="rounded-full border border-white/10 bg-[var(--bg-canvas)]/70 px-2.5 py-0.5 text-[var(--text-muted)]">
              {totalBucketDrops} Drops Tracked
            </span>
          </div>
        </div>

        {/* Main Full-Bleed Translucent Plinko Pyramid */}
        <div className="relative flex min-h-[450px] w-full items-center justify-center sm:min-h-[485px]">
          <div className="h-[450px] w-full sm:h-[485px]">
            <PixiPlinkoBoard
              ref={boardRef}
              rows={rows}
              risk={risk}
              turbo={turboMode}
              onBallLanded={onBallLanded}
              onPegHit={handlePegHit}
            />
          </div>

          {/* Sleek Right-Side Vertical Recent Multiplier Pill Strip */}
          {recentPills.length > 0 && (
            <div
              aria-label="Recent Plinko multipliers"
              className="pointer-events-none absolute right-2 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-1.5 sm:right-3"
            >
              {recentPills.map((pill, idx) => {
                const edge =
                  Math.abs(pill.bucket - (pill.totalBuckets - 1) / 2) /
                  Math.max(1, (pill.totalBuckets - 1) / 2)
                const lightText = edge > 0.72
                return (
                  <div
                    key={pill.id}
                    className="flex h-8 w-12 items-center justify-center rounded-lg text-[11px] font-black tabular-nums shadow-md transition-all duration-200 sm:w-14 sm:text-xs"
                    style={{
                      backgroundColor: pill.colorHex,
                      color: lightText ? '#ffffff' : '#09131c',
                      opacity: Math.max(0.35, 1 - idx * 0.11),
                      transform: idx === 0 ? 'scale(1.06)' : 'scale(1)',
                      boxShadow: idx === 0 ? `0 0 14px ${pill.colorHex}88` : '0 2px 6px rgba(0,0,0,0.35)',
                    }}
                  >
                    {formatPillMultiplier(pill.multiplier)}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Glowing Recent-Bucket Heat-Trail Bar with Live ×N Hit Badges */}
        <div
          aria-label="Bucket heat trail hit counters"
          className="w-full min-w-0 max-w-full rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-2.5 py-2"
        >
          <div className="mb-1.5 flex min-h-[16px] items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <Flame className="h-3 w-3 text-amber-400" />
              <span>Bucket Heat-Trail</span>
            </span>
            {lastLanded && (
              <span className="text-amber-200 tabular-nums">
                Last Hit: Slot #{lastLanded.bucket + 1} · {formatPillMultiplier(lastLanded.multiplier)}
              </span>
            )}
          </div>

          <div className="no-scrollbar flex w-full items-stretch gap-1 overflow-x-auto pb-0.5">
            {multipliers.map((mult, idx) => {
              const hits = bucketHits[idx] ?? 0
              const heatColor = plinkoHeatHex(idx, multipliers.length)
              const isLatest = lastLanded?.bucket === idx
              const isHot = hits >= 2 && hits >= maxBucketHit * 0.65
              const heatPct = totalBucketDrops > 0 ? Math.min(100, Math.round((hits / maxBucketHit) * 100)) : 0

              return (
                <div
                  key={`heat-slot-${rows}-${idx}`}
                  className={`relative flex min-w-[36px] flex-1 flex-col items-center justify-between rounded-lg border px-1 py-1 text-center transition-all duration-200 ${
                    isLatest
                      ? 'scale-[1.04] border-white/80 bg-white/12'
                      : isHot
                        ? 'border-amber-400/55 bg-amber-500/12'
                        : 'border-white/10 bg-[var(--bg-canvas)]/75'
                  }`}
                  style={
                    isLatest || isHot
                      ? { boxShadow: `0 0 ${isLatest ? 14 : 9}px ${heatColor}66` }
                      : undefined
                  }
                >
                  <span
                    className="text-[10px] font-black leading-none tabular-nums"
                    style={{ color: heatColor }}
                  >
                    {formatPillMultiplier(mult)}
                  </span>

                  <span
                    className={`mt-1 inline-flex min-w-[22px] items-center justify-center rounded-full px-1 py-0.5 text-[9px] font-black leading-none tabular-nums ${
                      hits >= 3
                        ? 'bg-amber-400 text-slate-950 shadow-[0_0_8px_rgba(251,191,36,0.65)]'
                        : hits > 0
                          ? 'bg-white/15 text-white'
                          : 'bg-white/5 text-slate-500'
                    }`}
                  >
                    ×{hits}
                  </span>

                  {/* Subtle Bottom Thermal Fill Bar */}
                  <span className="mt-1 block h-1 w-full overflow-hidden rounded-full bg-black/40">
                    <span
                      className="block h-full rounded-full transition-[width] duration-300"
                      style={{
                        width: `${heatPct}%`,
                        backgroundColor: heatColor,
                      }}
                    />
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      <AutoStrategyPanel
        game="plinko"
        currentStake={strategyStake}
        onApplyStake={handleApplyStrategyStake}
        lastOutcome={lastOutcome}
        onTriggerRound={triggerStrategyRound}
        isBusy={inFlight > 0}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="plinko"
        gameTitle="Plinko"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
