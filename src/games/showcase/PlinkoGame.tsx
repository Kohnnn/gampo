import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { round2 } from '../../core/format'
import { playSound } from '../../core/audio'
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
const BALL_BURSTS = [1, 3, 5, 10] as const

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
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(null)

  const lastStakeRef = useRef(10)
  const strategyStakeRef = useRef(10)
  const outcomeSeqRef = useRef(0)
  const dropSeqRef = useRef(0)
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

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(97, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  const multipliers = useMemo(
    () => getPlinkoMultipliers(rows, risk).map((m) => oddsPayoutMultiplier(m, 0.97, oddsMode)),
    [rows, risk, oddsMode],
  )
  const maxMultiplier = useMemo(() => Math.max(...multipliers), [multipliers])

  useEffect(() => {
    return () => {
      burstTimersRef.current.forEach((id) => window.clearTimeout(id))
      burstTimersRef.current = []
    }
  }, [])

  const launchDrop = useCallback(
    (amount: number, trackAuto?: boolean): string[] | null => {
      const totalStake = round2(amount * balls)
      if (!placeStake(totalStake, 'plinko')) return null

      lastStakeRef.current = amount
      strategyStakeRef.current = amount
      setStrategyStake(amount)
      const currentMults = getPlinkoMultipliers(rows, risk).map((m) =>
        oddsPayoutMultiplier(m, 0.97, oddsMode),
      )
      const droppedIds: string[] = []
      const staggerMs = turboMode ? 45 : 95
      const batch = { remaining: balls, stake: totalStake, payout: 0 }

      setInFlight((count) => count + balls)
      playSound('chip')

      for (let b = 0; b < balls; b += 1) {
        const seq = ++dropSeqRef.current
        const id = `plinko-ball-${Date.now()}-${seq}`
        droppedIds.push(id)
        dropBatchesRef.current.set(id, batch)

        // True unbiased binomial left/right path (every peg is 50/50)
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
    [balls, oddsMode, placeStake, risk, rows, turboMode],
  )

  const onPlay = useCallback(
    (amount: number) => {
      // Non-blocking: clicking Bet repeatedly drops simultaneous overlapping balls!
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
      } else if (payload.multiplier >= 2) {
        playSound('win')
      }

      const colorHex = plinkoHeatHex(payload.bucket, totalBuckets)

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

      {/* Balls Burst Selector */}
      <div>
        <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Balls</span>
        <div className="grid grid-cols-4 gap-1.5">
          {BALL_BURSTS.map((count) => (
            <button
              key={count}
              type="button"
              onClick={() => {
                playSound('click')
                setBalls(count)
              }}
              className={`rounded-lg border py-1.5 text-xs font-extrabold tabular-nums transition ${
                balls === count
                  ? 'border-[var(--accent-primary)]/75 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
              }`}
            >
              {count}
            </button>
          ))}
        </div>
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
      <div className="relative flex min-h-[470px] w-full items-center justify-center sm:min-h-[500px]">
        {/* Main Full-Bleed Translucent Plinko Pyramid */}
        <div className="h-[470px] w-full sm:h-[500px]">
          <PixiPlinkoBoard
            ref={boardRef}
            rows={rows}
            risk={risk}
            turbo={turboMode}
            onBallLanded={onBallLanded}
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
