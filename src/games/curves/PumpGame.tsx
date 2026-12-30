import { useCallback, useEffect, useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiPressureGauge, OdometerDisplay } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'

type PumpMode = 'Easy' | 'Medium' | 'Hard' | 'Expert'
const BURST_FLOOR: Record<PumpMode, number> = { Easy: 0.86, Medium: 0.74, Hard: 0.62, Expert: 0.5 }
const MULTIPLIER_SCALE: Record<PumpMode, number> = { Easy: 4.4, Medium: 5.2, Hard: 6, Expert: 7 }

function makeResult(stake: number, payout: number, multiplier: number, won: boolean, nonce?: number, meta?: Record<string, unknown>): BetResult {
  return { id: `pump-${Date.now()}-${nonce ?? 0}`, game: 'pump', stake, payout, net: payout - stake, multiplier, won, nonce, createdAt: Date.now(), meta }
}

export function PumpGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const [mode, setMode] = useState<PumpMode>('Medium')
  const [pressure, setPressure] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [active, setActive] = useState(false)
  const [burst, setBurst] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [stake, setStake] = useState(0)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [burstPoint, setBurstPoint] = useState(0.8)
  const [results, setResults] = useState<BetResult[]>([])

  const settle = useCallback((cashOut: boolean) => {
    if (!active || stake <= 0) return
    if (cashOut) {
      const payout = round2(stake * multiplier)
      creditReturn(payout, 'pump', { mode, pressure: round2(pressure), multiplier: round2(multiplier) })
      setResults((current) => [makeResult(stake, payout, multiplier, true, roundNonce, { mode, pressure }), ...current].slice(0, 8))
      setCashoutFlash(true)
      playSound('cashout')
      setActive(false)
      window.setTimeout(() => setCashoutFlash(false), reducedMotion ? 0 : 500)
      return
    }
    setBurst(true)
    setActive(false)
    setResults((current) => [makeResult(stake, 0, 0, false, roundNonce, { mode, pressure, burstPoint }), ...current].slice(0, 8))
    playSound('explode')
  }, [active, burstPoint, creditReturn, mode, multiplier, pressure, reducedMotion, roundNonce, stake])

  const startRound = useCallback((nextStake: number) => {
    if (!placeStake(nextStake, 'pump')) return
    const fairness = nextRoll('pump')
    const sampled = BURST_FLOOR[mode] + fairness.roll * (0.98 - BURST_FLOOR[mode])
    setStake(nextStake); setRoundNonce(fairness.nonce); setBurstPoint(sampled)
    setPressure(0.12); setMultiplier(1.08); setBurst(false); setCashoutFlash(false); setActive(true)
    playSound('spin')
  }, [mode, placeStake])

  const pump = useCallback(() => {
    if (!active) return
    const increment = nextRange('pump-step', 0.075, 0.14)
    const nextPressure = Math.min(1, pressure + increment)
    const nextMultiplier = 1 + nextPressure * MULTIPLIER_SCALE[mode]
    setPressure(nextPressure); setMultiplier(nextMultiplier); playSound('tick')
    if (nextPressure >= burstPoint) {
      setPressure(1); setMultiplier(0); setBurst(true); setActive(false)
      setResults((current) => [makeResult(stake, 0, 0, false, roundNonce, { mode, pressure: nextPressure, burstPoint }), ...current].slice(0, 8))
      playSound('explode')
    }
  }, [active, burstPoint, mode, pressure, roundNonce, stake])

  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(pump, reducedMotion ? 700 : 1100)
    return () => window.clearInterval(timer)
  }, [active, pump, reducedMotion])

  const status = useMemo(() => burst ? 'Burst! Start a new practice round.' : cashoutFlash ? 'Cashed out safely.' : active ? 'Pressure is rising. Pump again or cash out.' : 'Choose a mode, place a practice stake, then pump the orb.', [active, burst, cashoutFlash])

  return <GameWorkspace game="pump" onPlay={startRound} activeRound={active} onCashOut={() => settle(true)} results={results} betDockChildren={<label className="block text-xs text-slate-400">Pressure mode<select value={mode} onChange={(event) => setMode(event.target.value as PumpMode)} disabled={active} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white"><option>Easy</option><option>Medium</option><option>Hard</option><option>Expert</option></select></label>}>
    <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
      <section className="rounded-2xl border border-white/10 bg-black/20 p-4"><div className="mb-3 flex items-center justify-between"><div><p className="text-xs uppercase tracking-[.22em] text-cyan-300">Pressure lab</p><p className="mt-1 text-sm text-slate-400">{status}</p></div><span className="rounded-full border border-cyan-300/30 px-3 py-1 text-xs text-cyan-200">{mode}</span></div><PixiPressureGauge pressure={pressure} active={active} mode="Pump" cashoutFlash={cashoutFlash} burst={burst} reducedMotion={reducedMotion} /><div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs"><div className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="text-slate-500">Pressure</p><p className="mt-1 text-lg font-bold text-white">{Math.round(pressure * 100)}%</p></div><div className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="text-slate-500">Current</p><p className="mt-1 text-lg font-bold text-emerald-300">{formatMultiplier(multiplier)}</p></div><div className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="text-slate-500">Practice stake</p><p className="mt-1 text-lg font-bold text-gold-200">{formatCredits(stake)}</p></div></div></section>
      <aside className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-obsidian-900/70 p-4"><OdometerDisplay value={multiplier || 1} target={Math.max(1.1, multiplier)} min={1} max={8} label="Pressure multiplier" /><button type="button" onClick={pump} disabled={!active} className="rounded-xl border border-cyan-300/60 bg-cyan-300/15 px-4 py-3 text-sm font-bold text-cyan-100 shadow-[0_0_28px_rgba(34,211,238,.28)] disabled:opacity-40">Pump orb</button><button type="button" onClick={() => settle(true)} disabled={!active} className="rounded-xl border border-emerald-300/70 bg-emerald-400/20 px-4 py-3 text-sm font-black text-emerald-100 shadow-[0_0_30px_rgba(52,211,153,.35)] disabled:opacity-40">Cash Out Before Burst</button><p className="text-center text-[11px] leading-5 text-slate-500">The sampled burst point stays hidden while the pressure gauge climbs.</p></aside>
    </div>
  </GameWorkspace>
}
