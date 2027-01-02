import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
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

/** HTML5 Canvas Prehistoric Parallax Skyline & Descending Meteor Tracker (Zero-SVG) */
function DinoSkylineCanvas({
  distance,
  escapeProgress,
  crashed,
  cashoutFlash,
}: {
  distance: number
  escapeProgress: number
  crashed: boolean
  cashoutFlash: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const w = 720
    const h = 116
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }

    // Prehistoric volcanic sky gradient
    const sky = ctx.createLinearGradient(0, 0, 0, h)
    sky.addColorStop(0, crashed ? '#450a0a' : cashoutFlash ? '#052e16' : '#090d1a')
    sky.addColorStop(0.58, crashed ? '#7f1d1d' : '#1c142b')
    sky.addColorStop(1, '#1e1b2e')
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, w, h)

    // Slow parallax obsidian volcanoes
    const slowShift = -((distance * 0.45) % 240)
    for (let offset = slowShift; offset < w + 240; offset += 240) {
      ctx.fillStyle = '#171426'
      ctx.beginPath()
      ctx.moveTo(offset, 102)
      ctx.lineTo(offset + 58, 36)
      ctx.lineTo(offset + 116, 102)
      ctx.closePath()
      ctx.fill()

      ctx.fillStyle = '#1d1830'
      ctx.beginPath()
      ctx.moveTo(offset + 94, 102)
      ctx.lineTo(offset + 168, 26)
      ctx.lineTo(offset + 240, 102)
      ctx.closePath()
      ctx.fill()

      // Volcanic ember crater
      ctx.fillStyle = 'rgba(249, 115, 22, 0.58)'
      ctx.beginPath()
      ctx.ellipse(offset + 168, 27, 11, 3.2, 0, 0, Math.PI * 2)
      ctx.fill()
    }

    // Fast parallax foreground ridge
    const fastShift = -((distance * 1.15) % 180)
    ctx.fillStyle = '#0d1726'
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)'
    ctx.lineWidth = 1
    for (let offset = fastShift; offset < w + 180; offset += 180) {
      ctx.beginPath()
      ctx.moveTo(offset, h)
      ctx.lineTo(offset + 32, 74)
      ctx.lineTo(offset + 72, 95)
      ctx.lineTo(offset + 118, 68)
      ctx.lineTo(offset + 180, h)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }

    // Blazing Meteor & Flame Tail
    const meteorX = 110 + escapeProgress * 510
    const meteorY = 18 + escapeProgress * 66
    const tailGrad = ctx.createLinearGradient(meteorX - 115, meteorY - 36, meteorX, meteorY)
    tailGrad.addColorStop(0, 'rgba(251, 191, 36, 0)')
    tailGrad.addColorStop(0.62, 'rgba(249, 115, 22, 0.72)')
    tailGrad.addColorStop(1, 'rgba(254, 240, 138, 0.98)')
    ctx.strokeStyle = tailGrad
    ctx.lineWidth = 9
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(meteorX - 115, meteorY - 36)
    ctx.lineTo(meteorX, meteorY)
    ctx.stroke()

    ctx.fillStyle = 'rgba(249, 115, 22, 0.36)'
    ctx.beginPath()
    ctx.arc(meteorX, meteorY, 15, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#fef08a'
    ctx.strokeStyle = '#f97316'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(meteorX, meteorY, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    // Track Floor & Neon Sprint Energy Trail
    ctx.fillStyle = '#050b12'
    ctx.fillRect(0, 98, w, 18)
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(0, 98)
    ctx.lineTo(w, 98)
    ctx.stroke()

    const barWidth = Math.max(48, Math.round(escapeProgress * 640))
    const trailGrad = ctx.createLinearGradient(24, 0, 24 + barWidth, 0)
    trailGrad.addColorStop(0, 'rgba(0, 231, 1, 0.1)')
    trailGrad.addColorStop(0.7, 'rgba(0, 231, 1, 0.88)')
    trailGrad.addColorStop(1, '#fef08a')
    ctx.fillStyle = trailGrad
    ctx.beginPath()
    ctx.roundRect(24, 103, barWidth, 6, 3)
    ctx.fill()

    ctx.fillStyle = crashed ? '#ef4444' : '#00e701'
    ctx.strokeStyle = '#fef9c3'
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.arc(Math.min(680, 24 + barWidth), 106, 5.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }, [cashoutFlash, crashed, distance, escapeProgress])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Prehistoric parallax skyline and descending meteor altitude tracker"
      className="block h-[96px] w-full sm:h-[112px]"
    />
  )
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
          <section
            className={`relative overflow-hidden rounded-3xl border bg-[radial-gradient(ellipse_at_50%_0%,rgba(249,115,22,0.16)_0%,rgba(11,17,28,0.96)_55%,rgba(6,10,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.58)] transition-colors duration-300 sm:p-4 ${
              crashed
                ? 'border-rose-500/80'
                : cashoutFlash
                  ? 'border-[#00e701]/80'
                  : meteorAltitudeKm < 30 && running
                    ? 'border-orange-400/75'
                    : 'border-amber-400/30'
            }`}
          >
            {/* Meteor Heat Pressure Vignette */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 rounded-3xl transition-all duration-300"
              style={{
                boxShadow: crashed
                  ? 'inset 0 0 80px rgba(239,68,68,0.72)'
                  : cashoutFlash
                    ? 'inset 0 0 76px rgba(0,231,1,0.55)'
                    : running
                      ? `inset 0 0 ${Math.round(24 + escapeProgress * 54)}px ${
                          meteorAltitudeKm < 28 ? 'rgba(244,63,94,0.48)' : 'rgba(249,115,22,0.3)'
                        }`
                      : 'none',
              }}
            />

            {/* Cashout / Impact Shockwave Ring */}
            <AnimatePresence>
              {(crashed || cashoutFlash) && !reducedMotion && (
                <motion.div
                  key={crashed ? `dino-crash-${roundNonce}` : `dino-cash-${roundNonce}`}
                  aria-hidden="true"
                  initial={{ scale: 0.4, opacity: 0.95 }}
                  animate={{ scale: 2.15, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.58, ease: 'easeOut' }}
                  className={`pointer-events-none absolute left-1/2 top-1/2 z-30 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 ${
                    crashed
                      ? 'border-rose-500 shadow-[0_0_40px_rgba(239,68,68,0.85)]'
                      : 'border-[#00e701] shadow-[0_0_40px_rgba(0,231,1,0.85)]'
                  }`}
                />
              )}
            </AnimatePresence>

            {/* Burning Meteor Altitude HUD Header */}
            <div className="relative z-10 mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-black/45 px-3 py-2 text-[11px]">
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
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-400/20 px-2.5 py-0.5 text-xs font-black text-amber-100 shadow-[0_0_12px_rgba(251,191,36,0.28)]">
                  <Zap className="h-3 w-3 text-amber-300" /> {formatMultiplier(effectiveMultiplier)}
                </span>
              </div>
            </div>

            {/* HTML5 Canvas Parallax Prehistoric Skyline + Burning Meteor + Sprint Trail */}
            <div className="relative z-10 mb-2.5 overflow-hidden rounded-xl border border-amber-400/25 bg-[#070d17]">
              <DinoSkylineCanvas
                distance={distance}
                escapeProgress={escapeProgress}
                crashed={crashed}
                cashoutFlash={cashoutFlash}
              />
            </div>

            {/* Live Pixi Runner Canvas (preserves exact laser collision & checkpoint engine) */}
            <div className="relative z-10 overflow-hidden rounded-2xl border border-amber-400/25 bg-[var(--bg-canvas)] shadow-[inset_0_0_24px_rgba(0,0,0,0.5)]">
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
              {/* Clean High-Contrast Floating Live Multiplier Callout */}
              <div className="pointer-events-none absolute right-3 top-3 rounded-xl border border-amber-300/50 bg-[#060b14]/88 px-3 py-1.5 backdrop-blur-sm">
                <span className="block text-[9px] font-black uppercase tracking-[0.18em] text-amber-300/80">
                  {crashed ? 'IMPACT' : cashoutFlash ? 'EXTRACTED' : 'LIVE MULT'}
                </span>
                <span
                  className={`text-lg font-black tabular-nums leading-none ${
                    crashed ? 'text-rose-400' : cashoutFlash ? 'text-[#00e701]' : 'text-white'
                  }`}
                >
                  {crashed ? '0.00×' : formatMultiplier(effectiveMultiplier)}
                </span>
              </div>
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
