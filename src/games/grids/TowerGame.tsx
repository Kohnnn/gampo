import { useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { TowerBoard, type TowerFloor } from '../../engines/grid'
import { nextFloat } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type TowerMode = 'easy' | 'medium' | 'hard'
const modes: Record<TowerMode, { label: string; safe: number; floors: number; step: number }> = {
  easy: { label: 'Easy · 3 / 4 safe', safe: 3, floors: 4, step: 0.42 },
  medium: { label: 'Medium · 2 / 3 safe', safe: 2, floors: 3, step: 0.72 },
  hard: { label: 'Hard · 1 / 2 safe', safe: 1, floors: 2, step: 1.2 },
}

export function TowerGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [mode, setMode] = useState<TowerMode>('easy')
  const [inRound, setInRound] = useState(false)
  const [activeFloor, setActiveFloor] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [floors, setFloors] = useState<TowerFloor[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const config = modes[mode]
  const multiplier = activeFloor > 0 ? round2(1 + activeFloor * config.step) : 1
  const profit = round2(roundStake * (multiplier - 1))

  const makeFloors = (count: number, step: number): TowerFloor[] => Array.from({ length: count }, (_, index) => ({
    label: `Floor ${index + 1}`,
    multiplier: round2(1 + (index + 1) * step),
    status: index === 0 ? 'active' : 'locked',
    disabled: index !== 0,
  }))

  const startRound = (stake: number) => {
    if (inRound || !placeStake(stake, 'tower')) return
    setRoundStake(stake)
    setActiveFloor(0)
    setFloors(makeFloors(config.floors, config.step))
    setInRound(true)
    playSound('deal')
  }

  const settle = (payout: number, won: boolean, meta?: Record<string, unknown>) => {
    const result: BetResult = { id: `tower-${Date.now()}-${results.length}`, game: 'tower', stake: roundStake, payout, net: round2(payout - roundStake), multiplier: payout > 0 ? round2(payout / Math.max(1, roundStake)) : 0, won, createdAt: Date.now(), meta }
    setResults((current) => [result, ...current].slice(0, 8))
  }

  const cashOut = () => {
    if (!inRound || activeFloor <= 0) return
    const payout = round2(roundStake * multiplier)
    creditReturn(payout, 'tower', { mode, floor: activeFloor, multiplier })
    settle(payout, true, { mode, floor: activeFloor })
    setInRound(false)
    setFloors((current) => current.map((floor, index) => ({ ...floor, status: index < activeFloor ? 'safe' : 'locked', disabled: true })))
    playSound('cashout')
  }

  const onFloorClick = (index: number) => {
    if (!inRound || index !== activeFloor) return
    const safe = nextFloat(`tower:${mode}:${index}`) < config.safe / (config.safe + 1)
    if (!safe) {
      setFloors((current) => current.map((floor, floorIndex) => floorIndex === index ? { ...floor, status: 'danger', disabled: true } : floor))
      settle(0, false, { mode, floor: index + 1 })
      setInRound(false)
      playSound('explode')
      return
    }
    const nextFloor = index + 1
    playSound('win')
    if (nextFloor >= config.floors) {
      const payout = round2(roundStake * (1 + config.floors * config.step))
      creditReturn(payout, 'tower', { mode, floor: config.floors, complete: true })
      settle(payout, true, { mode, floor: config.floors, complete: true })
      setFloors((current) => current.map((floor) => ({ ...floor, status: 'safe', disabled: true })))
      setActiveFloor(config.floors)
      setInRound(false)
      playSound('bigwin')
      return
    }
    setActiveFloor(nextFloor)
    setFloors((current) => current.map((floor, floorIndex) => floorIndex === index ? { ...floor, status: 'safe', disabled: true } : floorIndex === nextFloor ? { ...floor, status: 'active', disabled: false } : floor))
  }

  const floorRows = useMemo(() => floors, [floors])

  return <GameWorkspace game="tower" onPlay={startRound} activeRound={inRound} onCashOut={cashOut} results={results} betDockChildren={<div className="space-y-2"><p className="text-xs text-slate-400">Pick a climb pattern</p><div className="grid grid-cols-3 gap-1">{(Object.keys(modes) as TowerMode[]).map((key) => <button key={key} type="button" disabled={inRound} onClick={() => setMode(key)} className={`rounded-lg border px-2 py-2 text-[10px] ${mode === key ? 'border-emerald-300/70 bg-emerald-400/20 text-emerald-100' : 'border-white/10 text-slate-400'}`}>{key}</button>)}</div><p className="text-[10px] text-slate-500">{config.label}</p></div>}>
    <div className="relative mx-auto w-full max-w-2xl space-y-3 rounded-2xl border border-gold-400/20 bg-obsidian-950/70 p-3">
      <div className="flex items-center justify-between text-xs text-slate-300"><span>{config.label}</span><span className="text-gold-200">{formatMultiplier(multiplier)} live return</span></div>
      <TowerBoard floors={floorRows} activeFloor={activeFloor} onFloorClick={onFloorClick} />
      {inRound && activeFloor > 0 && <button type="button" onClick={cashOut} className="w-full rounded-xl border-2 border-emerald-300 bg-emerald-500 px-4 py-3 text-sm font-black tracking-wide text-obsidian-950 shadow-[0_0_24px_rgba(52,211,153,.55)]">CASH OUT {formatMultiplier(multiplier)} <span className="font-semibold">(+{formatCredits(profit)})</span></button>}
      {!inRound && <p className="text-center text-xs text-slate-500">Reach a floor to unlock the emerald cash out action.</p>}
    </div>
  </GameWorkspace>
}
