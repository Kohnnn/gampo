import { useCallback, useEffect, useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiPressureGauge, OdometerDisplay } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'

function makeResult(stake: number, payout: number, multiplier: number, won: boolean, nonce?: number, meta?: Record<string, unknown>): BetResult {
  return { id: `drill-${Date.now()}-${nonce ?? 0}`, game: 'drill', stake, payout, net: payout - stake, multiplier, won, nonce, createdAt: Date.now(), meta }
}

export function DrillGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const [depthTarget, setDepthTarget] = useState(700)
  const [depth, setDepth] = useState(0)
  const [pressure, setPressure] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [active, setActive] = useState(false)
  const [burst, setBurst] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [stake, setStake] = useState(0)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [collapseDepth, setCollapseDepth] = useState(900)
  const [results, setResults] = useState<BetResult[]>([])

  const settle = useCallback((cashOut: boolean) => {
    if (!active || stake <= 0) return
    if (cashOut) {
      const payout = round2(stake * multiplier)
      creditReturn(payout, 'drill', { depth: Math.round(depth), targetDepth: depthTarget, multiplier: round2(multiplier) })
      setResults((current) => [makeResult(stake, payout, multiplier, true, roundNonce, { depth: Math.round(depth), targetDepth: depthTarget }), ...current].slice(0, 8))
      setCashoutFlash(true); setActive(false); playSound('cashout')
      window.setTimeout(() => setCashoutFlash(false), reducedMotion ? 0 : 500)
      return
    }
    setBurst(true); setActive(false)
    setResults((current) => [makeResult(stake, 0, 0, false, roundNonce, { depth: Math.round(depth), collapseDepth }), ...current].slice(0, 8))
    playSound('explode')
  }, [active, collapseDepth, creditReturn, depth, depthTarget, multiplier, reducedMotion, roundNonce, stake])

  const startRound = useCallback((nextStake: number) => {
    if (!placeStake(nextStake, 'drill')) return
    const fairness = nextRoll('drill')
    const targetBias = Math.min(0.18, (depthTarget - 100) / 7000)
    const sampledCollapse = Math.min(depthTarget, Math.max(170, depthTarget * (0.76 + fairness.roll * 0.28) - targetBias * depthTarget))
    setStake(nextStake); setRoundNonce(fairness.nonce); setCollapseDepth(sampledCollapse)
    setDepth(0); setPressure(0.04); setMultiplier(1.02); setBurst(false); setCashoutFlash(false); setActive(true)
    playSound('spin')
  }, [depthTarget, placeStake])

  const drill = useCallback(() => {
    if (!active) return
    const step = nextRange('drill-step', 28, 56)
    const nextDepth = Math.min(depthTarget, depth + step)
    const nextPressure = Math.min(1, nextDepth / Math.max(1, collapseDepth))
    const nextMultiplier = 1 + (nextDepth / Math.max(100, depthTarget)) * 5.8
    setDepth(nextDepth); setPressure(nextPressure); setMultiplier(nextMultiplier); playSound('tick')
    if (nextDepth >= collapseDepth) {
      setDepth(collapseDepth); setPressure(1); setMultiplier(0); setBurst(true); setActive(false)
      setResults((current) => [makeResult(stake, 0, 0, false, roundNonce, { depth: nextDepth, collapseDepth }), ...current].slice(0, 8))
      playSound('explode')
    }
  }, [active, collapseDepth, depth, depthTarget, roundNonce, stake])

  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(drill, reducedMotion ? 700 : 1100)
    return () => window.clearInterval(timer)
  }, [active, drill, reducedMotion])

  const status = useMemo(() => burst ? 'Cave-in detected. Start a new practice expedition.' : cashoutFlash ? 'Extraction complete. Credits returned safely.' : active ? 'Depth is increasing. Extract before the cave-in threshold.' : 'Select a depth target, place a practice stake, and start drilling.', [active, burst, cashoutFlash])

  return <GameWorkspace game="drill" onPlay={startRound} activeRound={active} onCashOut={() => settle(true)} results={results} betDockChildren={<label className="block text-xs text-slate-400">Target depth <span className="text-gold-200">{depthTarget}m</span><input aria-label="Target depth" type="range" min={250} max={1500} step={50} value={depthTarget} onChange={(event) => setDepthTarget(Number(event.target.value))} disabled={active} className="mt-2 w-full accent-amber-300" /></label>}>
    <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
      <section className="rounded-2xl border border-white/10 bg-black/20 p-4"><div className="mb-3 flex items-center justify-between"><div><p className="text-xs uppercase tracking-[.22em] text-amber-300">Depth drill</p><p className="mt-1 text-sm text-slate-400">{status}</p></div><span className="rounded-full border border-amber-300/30 px-3 py-1 text-xs text-amber-200">{depthTarget}m target</span></div><PixiPressureGauge pressure={pressure} active={active} mode="Drill" cashoutFlash={cashoutFlash} burst={burst} reducedMotion={reducedMotion} /><div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs"><div className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="text-slate-500">Depth</p><p className="mt-1 text-lg font-bold text-white">{Math.round(depth)}m</p></div><div className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="text-slate-500">Current</p><p className="mt-1 text-lg font-bold text-amber-200">{formatMultiplier(multiplier)}</p></div><div className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="text-slate-500">Practice stake</p><p className="mt-1 text-lg font-bold text-gold-200">{formatCredits(stake)}</p></div></div></section>
      <aside className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-obsidian-900/70 p-4"><OdometerDisplay value={multiplier || 1} target={Math.max(1.1, multiplier)} min={1} max={7} label="Depth multiplier" /><button type="button" onClick={drill} disabled={!active} className="rounded-xl border border-amber-300/60 bg-amber-300/15 px-4 py-3 text-sm font-bold text-amber-100 shadow-[0_0_28px_rgba(251,191,36,.28)] disabled:opacity-40">Drill deeper</button><button type="button" onClick={() => settle(true)} disabled={!active} className="rounded-xl border border-emerald-300/70 bg-emerald-400/20 px-4 py-3 text-sm font-black text-emerald-100 shadow-[0_0_30px_rgba(52,211,153,.35)] disabled:opacity-40">Cash Out at Safe Depth</button><p className="text-center text-[11px] leading-5 text-slate-500">Depth and pressure climb together until the sampled cave-in point.</p></aside>
    </div>
  </GameWorkspace>
}
