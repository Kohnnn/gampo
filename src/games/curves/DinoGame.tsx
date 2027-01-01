import { useCallback, useEffect, useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiRunnerCanvas, OdometerDisplay } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { dinoCrashPointFromRoll } from '../../core/gameMath'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'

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
  const [running, setRunning] = useState(false)
  const [crashed, setCrashed] = useState(false)
  const [jumping, setJumping] = useState(false)
  const [distance, setDistance] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [crashPoint, setCrashPoint] = useState(2)
  const [stake, setStake] = useState(0)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [lastCheckpoint, setLastCheckpoint] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])

  const settle = useCallback(
    (cashOut: boolean) => {
      if (!running || stake <= 0) return
      if (cashOut) {
        if (multiplier <= 1) return
        const payout = round2(stake * multiplier)
        creditReturn(payout, 'dino', {
          distance: Math.round(distance),
          multiplier: round2(multiplier),
          checkpoint: lastCheckpoint,
        })
        setResults((current) =>
          [
            makeResult(stake, payout, multiplier, true, roundNonce, {
              distance: Math.round(distance),
              checkpoint: lastCheckpoint,
            }),
            ...current,
          ].slice(0, 8),
        )
        setRunning(false)
        setCashoutFlash(true)
        playSound('cashout')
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
    [creditReturn, distance, lastCheckpoint, multiplier, reducedMotion, roundNonce, running, stake],
  )

  const startRun = useCallback(
    (nextStake: number) => {
      if (running || !placeStake(nextStake, 'dino')) return
      const fairness = nextRoll('dino')
      const sampledCrash = dinoCrashPointFromRoll(fairness.roll)
      setStake(nextStake)
      setRoundNonce(fairness.nonce)
      setCrashPoint(sampledCrash)
      setRunning(true)
      setCrashed(false)
      setJumping(false)
      setDistance(0)
      setMultiplier(1)
      setLastCheckpoint(0)
      setCashoutFlash(false)
      playSound('spin')
    },
    [placeStake, running],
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
      if (event.code === 'Space' || event.code === 'ArrowUp') {
        event.preventDefault()
        jump()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [running, jump])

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
    if (multiplier >= crashPoint) {
      settle(false)
      return undefined
    }
    const timer = window.setInterval(() => {
      setDistance((current) => current + nextRange('dino-distance', 2.4, 4.8))
      setMultiplier((current) => Math.min(crashPoint, current + nextRange('dino-multiplier', 0.012, 0.026)))
    }, reducedMotion ? 120 : 70)
    return () => window.clearInterval(timer)
  }, [crashPoint, multiplier, reducedMotion, running, settle])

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
      onCashOut={running && multiplier > 1 ? () => settle(true) : undefined}
      results={results}
    >
      <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
        <section className="rounded-2xl border border-cyan-300/20 bg-black/25 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs uppercase tracking-[.22em] text-cyan-300">Cyber-dino sprint</p>
              <p className="mt-1 text-sm text-slate-400">{status}</p>
            </div>
            <span className="rounded-full border border-cyan-300/30 bg-cyan-400/10 px-3 py-1 text-xs font-semibold text-cyan-200">
              {running ? 'Space to jump' : '60 FPS neon lane'}
            </span>
          </div>

          <div className="overflow-hidden rounded-xl border border-cyan-400/20 shadow-[0_0_30px_rgba(34,211,238,0.12)]">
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
            <div className="rounded-xl border border-white/10 bg-black/20 p-3">
              <p className="text-slate-500">Distance</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-white">{Math.round(distance)}m</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/20 p-3">
              <p className="text-slate-500">Current</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-cyan-200">{formatMultiplier(multiplier)}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/20 p-3">
              <p className="text-slate-500">Checkpoint</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-gold-200">{lastCheckpoint.toFixed(1)}x</p>
            </div>
          </div>
        </section>

        <aside className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-obsidian-900/70 p-4">
          <OdometerDisplay value={multiplier} target={Math.max(1.1, multiplier)} min={1} max={12} label="Sprint multiplier" />
          <button
            type="button"
            onClick={jump}
            disabled={!running || jumping}
            className="rounded-xl border border-cyan-300/60 bg-cyan-300/15 px-4 py-3 text-sm font-bold text-cyan-100 shadow-[0_0_28px_rgba(34,211,238,.28)] transition hover:bg-cyan-300/25 disabled:opacity-40"
          >
            {jumping ? 'Airborne…' : 'Jump Laser'}
          </button>
          <button
            type="button"
            onClick={() => settle(true)}
            disabled={!running || multiplier <= 1}
            className="rounded-xl border border-emerald-300/70 bg-emerald-400/20 px-4 py-3 text-sm font-black text-emerald-100 shadow-[0_0_30px_rgba(52,211,153,.35)] transition hover:bg-emerald-400/30 disabled:opacity-40"
          >
            Cash Out {running ? formatMultiplier(multiplier) : 'Before Impact'}
          </button>
          <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-center text-xs text-slate-400">
            Practice stake <span className="font-semibold text-gold-200">{formatCredits(stake)}</span>
          </div>
        </aside>
      </div>
    </GameWorkspace>
  )
}
