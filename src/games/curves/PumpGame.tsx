import { useCallback, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CheckCircle2, Flame } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { OdometerDisplay, PixiPressureGauge } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  oddsWinChance,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'

type PumpMode = 'Easy' | 'Medium' | 'Hard' | 'Expert'
const BURST_FLOOR: Record<PumpMode, number> = { Easy: 0.86, Medium: 0.74, Hard: 0.62, Expert: 0.5 }
const MULTIPLIER_SCALE: Record<PumpMode, number> = { Easy: 4.4, Medium: 5.5, Hard: 7.2, Expert: 9.5 }

function makeResult(
  stake: number,
  payout: number,
  multiplier: number,
  won: boolean,
  nonce?: number,
  meta?: Record<string, unknown>,
): BetResult {
  return {
    id: `pump-${Date.now()}-${nonce ?? 0}`,
    game: 'pump',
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

export function PumpGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(96, oddsMode)

  const [mode, setMode] = useState<PumpMode>('Medium')
  const [pressure, setPressure] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [active, setActive] = useState(false)
  const [burst, setBurst] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [collectedBadge, setCollectedBadge] = useState<{ payout: number; multiplier: number } | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [stake, setStake] = useState(0)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [burstPoint, setBurstPoint] = useState(0.8)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const settle = useCallback(
    (cashOut: boolean) => {
      if (!active || stake <= 0) return
      if (cashOut) {
        const finalMult = round2(multiplier)
        const payout = round2(stake * finalMult)
        creditReturn(payout, 'pump', { mode, pressure: round2(pressure), multiplier: finalMult })
        setResults((current) =>
          [makeResult(stake, payout, finalMult, true, roundNonce, { mode, pressure }), ...current].slice(0, 8),
        )
        setCashoutFlash(true)
        setCollectedBadge({ payout, multiplier: finalMult })
        if (finalMult >= getBigWinThreshold('pump')) {
          setBigWin({ amount: payout, multiplier: finalMult })
          playSound('bigwin')
        } else {
          playSound('cashout')
        }
        setActive(false)
        window.setTimeout(() => setCashoutFlash(false), reducedMotion ? 0 : 900)
        return
      }
      setBurst(true)
      setActive(false)
      setCollectedBadge(null)
      setResults((current) =>
        [makeResult(stake, 0, 0, false, roundNonce, { mode, pressure, burstPoint }), ...current].slice(0, 8),
      )
      playSound('explode')
    },
    [active, burstPoint, creditReturn, mode, multiplier, pressure, reducedMotion, roundNonce, stake],
  )

  const startRound = useCallback(
    (nextStake: number) => {
      if (!placeStake(nextStake, 'pump')) return
      setBigWin(null)
      setCollectedBadge(null)
      const fairness = nextRoll('pump')
      const boostedFloor = Math.min(0.95, oddsWinChance(BURST_FLOOR[mode], oddsMode))
      const sampled = boostedFloor + fairness.roll * Math.max(0.03, 0.99 - boostedFloor)
      setStake(nextStake)
      setRoundNonce(fairness.nonce)
      setBurstPoint(sampled)
      setPressure(0.14)
      setMultiplier(oddsPayoutMultiplier(1 + 0.14 * MULTIPLIER_SCALE[mode] * 0.45, 0.96, oddsMode))
      setBurst(false)
      setCashoutFlash(false)
      setActive(true)
      playSound('spin')
    },
    [mode, oddsMode, placeStake],
  )

  const pump = useCallback(() => {
    if (!active) return
    const increment = nextRange('pump-step', 0.08, 0.145)
    const nextPressure = Math.min(1, pressure + increment)
    const nextMultiplier = oddsPayoutMultiplier(
      1 + Math.pow(nextPressure, 1.35) * MULTIPLIER_SCALE[mode],
      0.96,
      oddsMode,
    )
    setPressure(nextPressure)
    setMultiplier(nextMultiplier)
    playSound('tick')
    if (nextPressure >= burstPoint) {
      setPressure(1)
      setMultiplier(0)
      setBurst(true)
      setActive(false)
      setCollectedBadge(null)
      setResults((current) =>
        [
          makeResult(stake, 0, 0, false, roundNonce, { mode, pressure: nextPressure, burstPoint }),
          ...current,
        ].slice(0, 8),
      )
      playSound('explode')
    }
  }, [active, burstPoint, mode, oddsMode, pressure, roundNonce, stake])

  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(pump, turboMode ? 480 : reducedMotion ? 850 : 1250)
    return () => window.clearInterval(timer)
  }, [active, pump, reducedMotion, turboMode])

  const clampedPressure = Math.min(1, Math.max(0, pressure))

  const status = useMemo(
    () =>
      burst
        ? 'Balloon popped! Start a fresh round.'
        : collectedBadge
          ? `Collected ${formatMultiplier(collectedBadge.multiplier)} (+${formatCredits(collectedBadge.payout)})`
          : active
            ? 'Pressure climbing — Pump again or Collect before rupture.'
            : 'Choose difficulty and inflate the pressure sphere.',
    [active, burst, collectedBadge],
  )

  return (
    <GameWorkspace
      game="pump"
      onPlay={startRound}
      activeRound={active}
      onCashOut={active ? () => settle(true) : undefined}
      supportsAuto={false}
      expectedMultiplier={active ? round2(multiplier) : round2(1 + 0.5 * MULTIPLIER_SCALE[mode])}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Difficulty</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(['Easy', 'Medium', 'Hard', 'Expert'] as const).map((item) => (
              <button
                key={item}
                type="button"
                disabled={active}
                onClick={() => {
                  playSound('click')
                  setMode(item)
                }}
                className={`rounded-lg border py-2 text-xs font-extrabold transition ${
                  mode === item
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                {item}
              </button>
            ))}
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
      }
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        {/* Top Status Pill + Recent Outcomes Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-bold ${
              burst
                ? 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                : collectedBadge
                  ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
            }`}
          >
            {burst && <Flame className="h-3.5 w-3.5" />}
            {collectedBadge && <CheckCircle2 className="h-3.5 w-3.5" />}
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
          <section className="relative rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_50%_45%,var(--bg-stage-glow),transparent_68%),var(--bg-panel)] p-4">
            <div className="relative flex items-center justify-center">
              <PixiPressureGauge
                pressure={clampedPressure}
                multiplier={multiplier}
                active={active}
                mode="Pump"
                burst={burst}
                cashoutFlash={cashoutFlash}
                reducedMotion={reducedMotion}
                size={316}
              />

              {/* Sleek Glowing Green Collect Badge */}
              <AnimatePresence>
                {collectedBadge && !active && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.85, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border-2 border-[#00e701] bg-[#091812]/95 px-5 py-1.5 text-center shadow-[0_0_26px_rgba(0,231,1,0.45)]"
                  >
                    <span className="text-sm font-black text-[#00e701] tabular-nums">
                      {formatMultiplier(collectedBadge.multiplier)} · +{formatCredits(collectedBadge.payout)}
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Pressure</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--text-primary)]">
                  {Math.round(clampedPressure * 100)}%
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Current</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-primary)]">
                  {formatMultiplier(multiplier)}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Stake</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-gold)]">
                  {formatCredits(stake)}
                </p>
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
            <OdometerDisplay
              value={multiplier || 1}
              target={Math.max(1.1, multiplier)}
              min={1}
              max={10}
              label="Pressure multiplier"
            />
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={pump}
              disabled={!active}
              className="rounded-xl border border-[var(--accent-gold)]/65 bg-[var(--accent-gold)]/15 px-4 py-3 text-sm font-black text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/25 disabled:opacity-40"
            >
              Pump Sphere
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => settle(true)}
              disabled={!active}
              className="stake-cta-primary rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40"
            >
              Collect {active ? formatMultiplier(multiplier) : ''}
            </motion.button>
          </aside>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="pump"
        gameTitle="Pump"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
