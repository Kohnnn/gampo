import { useCallback, useEffect, useMemo, useState } from 'react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { PixiRunnerCanvas, OdometerDisplay } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-dino') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function makeResult(
  stake: number,
  payout: number,
  multiplier: number,
  won: boolean,
  nonce?: number,
  meta?: Record<string, unknown>,
): BetResult {
  return {
    id: `dino-${Date.now()}-${nonce ?? 0}`,
    game: 'dino',
    stake,
    payout,
    net: payout - stake,
    multiplier,
    won,
    nonce,
    createdAt: Date.now(),
    meta,
  }
}

export function DinoGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(96, oddsMode)
  const [running, setRunning] = useState(false)
  const [crashed, setCrashed] = useState(false)
  const [jumping, setJumping] = useState(false)
  const [distance, setDistance] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [stake, setStake] = useState(0)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [lastCheckpoint, setLastCheckpoint] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const effectiveMultiplier = useMemo(
    () => oddsPayoutMultiplier(multiplier, 0.96, oddsMode),
    [multiplier, oddsMode],
  )

  const settle = useCallback(
    (cashOut: boolean) => {
      if (!running || stake <= 0) return
      if (cashOut) {
        const finalMult = oddsPayoutMultiplier(multiplier, 0.96, oddsMode)
        const payout = round2(stake * finalMult)
        creditReturn(payout, 'dino', {
          distance: Math.round(distance),
          multiplier: finalMult,
          checkpoint: lastCheckpoint,
        })
        setResults((current) =>
          [
            makeResult(stake, payout, finalMult, true, roundNonce, {
              distance: Math.round(distance),
              checkpoint: lastCheckpoint,
            }),
            ...current,
          ].slice(0, 8),
        )
        setRunning(false)
        setCashoutFlash(true)
        if (finalMult >= getBigWinThreshold('dino')) {
          setBigWin({ amount: payout, multiplier: finalMult })
          playSound('bigwin')
        } else {
          playSound('cashout')
        }
        window.setTimeout(() => setCashoutFlash(false), reducedMotion ? 0 : 500)
        return
      }
      setRunning(false)
      setCrashed(true)
      setResults((current) =>
        [
          makeResult(stake, 0, 0, false, roundNonce, {
            distance: Math.round(distance),
            checkpoint: lastCheckpoint,
          }),
          ...current,
        ].slice(0, 8),
      )
      playSound('explode')
    },
    [creditReturn, distance, lastCheckpoint, multiplier, oddsMode, reducedMotion, roundNonce, running, stake],
  )

  const startRun = useCallback(
    (nextStake: number) => {
      if (!placeStake(nextStake, 'dino')) return
      setBigWin(null)
      const fairness = nextRoll('dino')
      setStake(nextStake)
      setRoundNonce(fairness.nonce)
      setRunning(true)
      setCrashed(false)
      setJumping(false)
      setDistance(0)
      setMultiplier(1)
      setLastCheckpoint(0)
      setCashoutFlash(false)
      playSound('spin')
    },
    [placeStake],
  )

  const jump = useCallback(() => {
    if (!running || jumping) return
    setJumping(true)
    playSound('click')
    window.setTimeout(() => setJumping(false), reducedMotion ? 140 : 620)
  }, [jumping, reducedMotion, running])

  useEffect(() => {
    if (!running) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'ArrowUp') {
        event.preventDefault()
        jump()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [running, jump])

  useGameSpacebar(
    () => {
      if (bigWin) {
        setBigWin(null)
        return
      }
      if (running) {
        jump()
        return
      }
      startRun(readDockStake(stake || 10))
    },
    true,
    {
      onShiftTrigger: () => {
        if (running) settle(true)
      },
    },
  )

  const handleCrash = useCallback(() => {
    if (!running) return
    settle(false)
  }, [running, settle])

  const handleCheckpoint = useCallback(
    (checkpoint: number) => {
      if (checkpoint > lastCheckpoint) {
        setLastCheckpoint(checkpoint)
        playSound('tick')
      }
    },
    [lastCheckpoint],
  )

  useEffect(() => {
    if (!running) return undefined
    const timer = window.setInterval(() => {
      setDistance((current) => current + nextRange('dino-distance', turboMode ? 4.2 : 2.4, turboMode ? 7.2 : 4.8))
      setMultiplier((current) => Math.min(12, current + nextRange('dino-multiplier', turboMode ? 0.025 : 0.012, turboMode ? 0.05 : 0.026)))
    }, turboMode ? 45 : reducedMotion ? 120 : 70)
    return () => window.clearInterval(timer)
  }, [reducedMotion, running, turboMode])

  const status = useMemo(
    () =>
      crashed
        ? 'Laser impact! Place a new practice bet to sprint again.'
        : cashoutFlash
          ? 'Sprint secured. Practice credits returned safely.'
          : running
            ? 'Cyber-dino live — press Space or click Jump over crimson lasers.'
            : 'Place a practice bet in the dock to launch the cyber-dino sprint.',
    [cashoutFlash, crashed, running],
  )

  return (
    <GameWorkspace
      game="dino"
      onPlay={startRun}
      activeRound={running}
      onCashOut={running ? () => settle(true) : undefined}
      supportsAuto={false}
      expectedMultiplier={running ? effectiveMultiplier : oddsPayoutMultiplier(2.5, 0.96, oddsMode)}
      results={results}
      betDockChildren={
        <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
          <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
            {oddsCfg.shortLabel} Odds
          </span>
          <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
            {effectiveRtpPct.toFixed(1)}% RTP
          </span>
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-bold text-[var(--text-secondary)]">
            {status}
          </span>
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

        <div className="grid gap-4 lg:grid-cols-[1fr_250px]">
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
            <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]">
              <PixiRunnerCanvas
                running={running}
                jumping={jumping}
                distance={distance}
                multiplier={multiplier}
                crashed={crashed}
                onCrash={handleCrash}
                onCheckpoint={handleCheckpoint}
                reducedMotion={reducedMotion}
                height={270}
              />
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Distance</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--text-primary)]">{Math.round(distance)}m</p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Current</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-primary)]">{formatMultiplier(effectiveMultiplier)}</p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Checkpoint</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-gold)]">{lastCheckpoint.toFixed(1)}×</p>
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
            <OdometerDisplay value={effectiveMultiplier} target={Math.max(1.1, effectiveMultiplier)} min={1} max={12} label="Sprint multiplier" />
            <button
              type="button"
              onClick={jump}
              disabled={!running || jumping}
              className="rounded-xl border border-[var(--accent-secondary)]/60 bg-[var(--accent-secondary)]/20 px-4 py-3 text-sm font-black text-[var(--text-primary)] transition hover:bg-[var(--accent-secondary)]/30 disabled:opacity-40"
            >
              {jumping ? 'Airborne…' : 'Jump Laser'}
            </button>
            <button
              type="button"
              onClick={() => settle(true)}
              disabled={!running}
              className="stake-cta-primary rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40"
            >
              Cash Out {running ? formatMultiplier(effectiveMultiplier) : ''}
            </button>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5 text-center text-xs text-[var(--text-muted)]">
              Stake <span className="font-bold text-[var(--accent-gold)] tabular-nums">{formatCredits(stake)}</span>
            </div>
          </aside>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="dino"
        gameTitle="Dino"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
