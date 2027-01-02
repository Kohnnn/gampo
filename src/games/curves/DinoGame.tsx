import { useCallback, useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Flame, Gauge, ShieldAlert, Zap } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { PixiRunnerCanvas, OdometerDisplay } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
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

const CUTIN_MASCOT_SRC = '/assets/games/hosts/host-gameshow-win.webp?v=2120'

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
  const [dockStake, setDockStake] = useState(10)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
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
        if (finalMult >= 10) {
          setCutIn({
            id: `dino-cutin-${Date.now()}`,
            title: `METEOR ESCAPE ${formatMultiplier(finalMult)}`,
            subtitle: `APEX SPRINT · +${formatCredits(payout)}`,
            badge: 'EXTINCTION DODGED',
            mascotSrc: CUTIN_MASCOT_SRC,
            accentHex: '#f59e0b',
            secondaryHex: '#0f172a',
          })
        }
        if (finalMult >= getBigWinThreshold('dino')) {
          setBigWin({ amount: payout, multiplier: finalMult })
          playSound('bigwin')
          triggerHaptic('bigWin')
        } else {
          playSound('cashout')
          triggerHaptic('cashout')
        }
        window.setTimeout(() => setCashoutFlash(false), reducedMotion ? 0 : 600)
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
      triggerHaptic('mineBoom')
    },
    [creditReturn, distance, lastCheckpoint, multiplier, oddsMode, reducedMotion, roundNonce, running, stake],
  )

  const startRun = useCallback(
    (nextStake: number) => {
      if (!placeStake(nextStake, 'dino')) return
      setBigWin(null)
      setCutIn(null)
      const fairness = nextRoll('dino')
      setStake(nextStake)
      setDockStake(nextStake)
      setRoundNonce(fairness.nonce)
      setRunning(true)
      setCrashed(false)
      setJumping(false)
      setDistance(0)
      setMultiplier(1)
      setLastCheckpoint(0)
      setCashoutFlash(false)
      playSound('jetTakeoff')
      triggerHaptic('spinKick')
    },
    [placeStake],
  )

  const jump = useCallback(() => {
    if (!running || jumping) return
    setJumping(true)
    playSound('click')
    triggerHaptic('tap')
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
        playSound('tick', { step: Math.round(checkpoint) })
        triggerHaptic('tap')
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

  const escapeProgress = Math.min(1, Math.max(0, (effectiveMultiplier - 1) / 11))
  const meteorAltitudeKm = Math.max(1.2, round2(85 - escapeProgress * 81))
  const meteorX = 110 + escapeProgress * 510
  const meteorY = 18 + escapeProgress * 66
  const parallaxShiftSlow = -((distance * 0.45) % 240)
  const parallaxShiftFast = -((distance * 1.15) % 180)
  const liveReturn = round2(stake * effectiveMultiplier)

  const status = useMemo(
    () =>
      crashed
        ? 'Impact shockwave! Place a new stake to sprint again.'
        : cashoutFlash
          ? 'Escape secured! Virtual GC extracted safely.'
          : running
            ? 'Meteor descending — Space / Jump over crimson lasers or Cash Out.'
            : 'Place a stake in the dock to launch the meteor-escape sprint.',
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
      stake={dockStake}
      onStakeChange={setDockStake}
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
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3.5 overflow-x-clip">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-bold ${
              crashed
                ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                : cashoutFlash
                  ? 'border-[#00e701]/50 bg-[#00e701]/15 text-[#00e701]'
                  : 'border-amber-400/30 bg-[var(--bg-panel)] text-[var(--text-secondary)]'
            }`}
          >
            {crashed ? <ShieldAlert className="h-3.5 w-3.5 text-rose-400" /> : <Flame className="h-3.5 w-3.5 text-amber-400" />}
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

        <div className="grid gap-4 lg:grid-cols-[1fr_256px]">
          {/* Cinematic Meteor-Escape Track Stage */}
          <section className="relative overflow-hidden rounded-3xl border border-amber-400/30 bg-[radial-gradient(ellipse_at_50%_0%,rgba(249,115,22,0.16)_0%,rgba(11,17,28,0.96)_55%,rgba(6,10,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.58)] sm:p-4">
            {/* Burning Meteor Altitude HUD Header */}
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-black/45 px-3 py-2 text-[11px]">
              <div className="flex items-center gap-2 font-black uppercase tracking-wider text-amber-200">
                <Flame className="h-3.5 w-3.5 text-orange-400" />
                Meteor Altitude:
                <span className={`tabular-nums ${meteorAltitudeKm < 25 ? 'text-rose-400' : 'text-amber-300'}`}>
                  {meteorAltitudeKm.toFixed(1)} km
                </span>
              </div>
              <div className="flex items-center gap-2 font-extrabold tabular-nums">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2 py-0.5 text-emerald-300">
                  <Gauge className="h-3 w-3" /> {Math.round(distance)}m
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 bg-amber-400/15 px-2.5 py-0.5 text-amber-200">
                  <Zap className="h-3 w-3" /> {formatMultiplier(effectiveMultiplier)}
                </span>
              </div>
            </div>

            {/* Responsive Layered SVG Parallax Prehistoric Skyline + Burning Meteor + Glowing Sprint Trail */}
            <div className="mb-2.5 overflow-hidden rounded-xl border border-amber-400/20 bg-[#070d17]">
              <svg
                viewBox="0 0 720 116"
                className="h-auto w-full select-none"
                role="img"
                aria-label="Prehistoric parallax skyline and descending meteor altitude tracker"
              >
                <defs>
                  <linearGradient id="dino-sky" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor={crashed ? '#450a0a' : '#090d1a'} />
                    <stop offset="55%" stopColor={crashed ? '#7f1d1d' : '#1b1429'} />
                    <stop offset="100%" stopColor="#1e1b2e" />
                  </linearGradient>
                  <linearGradient id="dino-meteor-tail" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#fbbf24" stopOpacity="0" />
                    <stop offset="65%" stopColor="#f97316" stopOpacity="0.65" />
                    <stop offset="100%" stopColor="#fef08a" stopOpacity="0.98" />
                  </linearGradient>
                  <linearGradient id="dino-trail-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#00e701" stopOpacity="0" />
                    <stop offset="70%" stopColor="#00e701" stopOpacity="0.85" />
                    <stop offset="100%" stopColor="#fef08a" stopOpacity="1" />
                  </linearGradient>
                </defs>

                <rect x="0" y="0" width="720" height="116" fill="url(#dino-sky)" />

                {/* Distant prehistoric volcanoes (slow parallax layer) */}
                <g transform={`translate(${parallaxShiftSlow}, 0)`}>
                  {[0, 240, 480, 720].map((offset) => (
                    <g key={offset} transform={`translate(${offset}, 0)`}>
                      <polygon points="0,104 58,36 116,104" fill="#171426" stroke="#f59e0b" strokeOpacity="0.14" />
                      <polygon points="94,104 168,26 240,104" fill="#1d1830" stroke="#fb923c" strokeOpacity="0.18" />
                      {/* Volcanic glow crater */}
                      <ellipse cx="168" cy="27" rx="10" ry="3" fill="#f97316" opacity="0.55" />
                    </g>
                  ))}
                </g>

                {/* Foreground obsidian ridge + neon jungle silhouettes (fast parallax layer) */}
                <g transform={`translate(${parallaxShiftFast}, 0)`}>
                  {[0, 180, 360, 540, 720].map((offset) => (
                    <g key={offset} transform={`translate(${offset}, 0)`}>
                      <polygon points="0,116 32,74 72,96 118,68 180,116" fill="#0d1726" stroke="#38bdf8" strokeOpacity="0.15" />
                    </g>
                  ))}
                </g>

                {/* Burning Meteor blazing diagonally across sky */}
                <g>
                  <line
                    x1={meteorX - 110}
                    y1={meteorY - 34}
                    x2={meteorX}
                    y2={meteorY}
                    stroke="url(#dino-meteor-tail)"
                    strokeWidth="9"
                    strokeLinecap="round"
                  />
                  <circle cx={meteorX} cy={meteorY} r="13" fill="#f97316" opacity="0.35" />
                  <circle cx={meteorX} cy={meteorY} r="7" fill="#fef08a" stroke="#f97316" strokeWidth="2.5" />
                </g>

                {/* Glowing Dino Sprint Energy Trail along track floor */}
                <rect x="0" y="98" width="720" height="18" fill="#050b12" />
                <line x1="0" y1="98" x2="720" y2="98" stroke="#fbbf24" strokeOpacity="0.35" strokeWidth="1.5" />
                <rect
                  x="24"
                  y="103"
                  width={Math.max(48, Math.round(escapeProgress * 640))}
                  height="6"
                  rx="3"
                  fill="url(#dino-trail-grad)"
                />
                {/* Sprint runner marker node */}
                <circle
                  cx={Math.min(680, 24 + Math.max(48, Math.round(escapeProgress * 640)))}
                  cy="106"
                  r="5.5"
                  fill={crashed ? '#ef4444' : '#00e701'}
                  stroke="#fef9c3"
                  strokeWidth="1.8"
                />
              </svg>
            </div>

            {/* Live Pixi Runner Canvas (preserves exact laser collision & checkpoint engine) */}
            <div className="overflow-hidden rounded-2xl border border-amber-400/25 bg-[var(--bg-canvas)] shadow-[inset_0_0_24px_rgba(0,0,0,0.5)]">
              <PixiRunnerCanvas
                running={running}
                jumping={jumping}
                distance={distance}
                multiplier={multiplier}
                crashed={crashed}
                onCrash={handleCrash}
                onCheckpoint={handleCheckpoint}
                reducedMotion={reducedMotion}
                height={255}
              />
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-white/10 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Distance</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--text-primary)]">{Math.round(distance)}m</p>
              </div>
              <div className="rounded-xl border border-[#00e701]/25 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Live Return</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[#00e701]">
                  {running ? formatCredits(liveReturn) : formatMultiplier(effectiveMultiplier)}
                </p>
              </div>
              <div className="rounded-xl border border-amber-400/25 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Checkpoint</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-amber-300">{lastCheckpoint.toFixed(1)}×</p>
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-3 rounded-3xl border border-amber-400/25 bg-[var(--bg-panel)] p-4">
            <OdometerDisplay value={effectiveMultiplier} target={Math.max(1.1, effectiveMultiplier)} min={1} max={12} label="Escape multiplier" />
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={jump}
              disabled={!running || jumping}
              className="rounded-xl border border-cyan-400/60 bg-cyan-500/20 px-4 py-3 text-sm font-black text-cyan-100 transition hover:bg-cyan-500/30 disabled:opacity-40"
            >
              {jumping ? 'Airborne…' : 'Jump Laser (Space)'}
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              animate={
                running && !reducedMotion
                  ? {
                      boxShadow: [
                        '0 0 14px rgba(0,231,1,0.35)',
                        '0 0 32px rgba(251,191,36,0.6)',
                        '0 0 14px rgba(0,231,1,0.35)',
                      ],
                    }
                  : undefined
              }
              transition={{ duration: 1.1, repeat: Infinity }}
              onClick={() => settle(true)}
              disabled={!running}
              className="stake-cta-primary rounded-xl px-4 py-3.5 text-sm font-black disabled:opacity-40"
            >
              Cash Out {running ? formatMultiplier(effectiveMultiplier) : ''}
            </motion.button>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5 text-center text-xs text-[var(--text-muted)]">
              Stake <span className="font-bold text-[var(--accent-gold)] tabular-nums">{formatCredits(stake)}</span>
            </div>
          </aside>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Jump / Cash Out or Launch Sprint CTA */}
      <div
        data-mobile-thumb-bar="dino-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {running ? (
          <>
            <button
              type="button"
              disabled={jumping}
              onClick={jump}
              className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-cyan-400/60 bg-cyan-500/20 px-4 py-2 text-xs font-black uppercase tracking-wider text-cyan-100 active:scale-[0.97] disabled:opacity-45"
            >
              <Zap className="h-4 w-4 shrink-0" />
              <span>{jumping ? 'Airborne' : 'Jump'}</span>
            </button>
            <button
              type="button"
              onClick={() => settle(true)}
              className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-[#00e701] via-[#22c55e] to-[#facc15] px-3.5 py-2 text-xs font-black uppercase tracking-wider text-[#041407] shadow-[0_0_24px_rgba(0,231,1,0.38)] active:scale-[0.98]"
            >
              <span className="truncate">Cash Out {formatMultiplier(effectiveMultiplier)}</span>
              <span className="shrink-0 rounded-lg bg-black/20 px-2 py-0.5 tabular-nums">
                {formatCredits(liveReturn)}
              </span>
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => startRun(readDockStake(dockStake))}
            className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
          >
            <Flame className="h-4 w-4 shrink-0" />
            <span className="truncate">Launch Sprint · {formatCredits(dockStake)}</span>
          </button>
        )}
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />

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
