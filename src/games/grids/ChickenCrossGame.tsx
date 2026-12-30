import { useMemo, useState } from 'react'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { LaneBoard, type Lane } from '../../engines/grid'

type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Daredevil'
const SETTINGS: Record<Difficulty, { hazard: number; step: number }> = {
  Easy: { hazard: 0.12, step: 1.25 },
  Medium: { hazard: 0.2, step: 1.45 },
  Hard: { hazard: 0.29, step: 1.75 },
  Daredevil: { hazard: 0.4, step: 2.2 },
}

export function ChickenCrossGame() {
  const [stake, setStake] = useState(10)
  const [difficulty, setDifficulty] = useState<Difficulty>('Easy')
  const [active, setActive] = useState(false)
  const [laneIndex, setLaneIndex] = useState(-1)
  const [multiplier, setMultiplier] = useState(1)
  const [message, setMessage] = useState('Choose a crossing pace, then place a practice bet.')
  const [results, setResults] = useState<BetResult[]>([])
  const balance = useWalletStore(state => state.balance)
  const placeStake = useWalletStore(state => state.placeStake)
  const creditReturn = useWalletStore(state => state.creditReturn)
  const config = SETTINGS[difficulty]

  const lanes = useMemo<Lane[]>(() => Array.from({ length: 7 }, (_, index) => ({
    label: index < 0 ? 'Start' : index === 6 ? 'Coop' : `Road ${index + 1}`,
    progress: index <= laneIndex ? 1 : 0.08,
    status: index <= laneIndex ? 'safe' : index === laneIndex + 1 && active ? 'active' : 'locked',
    color: index <= laneIndex ? 0x38dca2 : 0xf2c95c,
  })), [active, laneIndex])

  const finish = (payout: number, won: boolean, text: string) => {
    const result: BetResult = {
      id: `chickencross-${Date.now()}`,
      game: 'chickencross',
      stake,
      payout,
      net: payout - stake,
      multiplier: payout / Math.max(0.01, stake),
      won,
      nonce: nextRoll('chickencross:result').nonce,
      createdAt: Date.now(),
    }
    setResults(previous => [result, ...previous].slice(0, 8))
    setActive(false)
    setMessage(text)
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'chickencross')) return
    setStake(safeStake)
    setLaneIndex(-1)
    setMultiplier(1)
    setActive(true)
    setMessage(`${difficulty} crossing started. Hop one lane at a time.`)
    playSound('chip')
  }

  const hop = () => {
    if (!active) return
    const nextLane = laneIndex + 1
    const hazard = nextFloat(`chickencross:${difficulty}:${nextLane}`) < config.hazard
    playSound('tick')
    if (hazard) {
      playSound('explode')
      setLaneIndex(nextLane)
      finish(0, false, 'A road hazard stopped the crossing. Try a new route.')
      return
    }
    const nextMultiplier = 1 + (nextLane + 1) * 0.22 * config.step
    setLaneIndex(nextLane)
    setMultiplier(nextMultiplier)
    if (nextLane >= 6) {
      const payout = stake * nextMultiplier
      creditReturn(payout, 'chickencross', { difficulty, multiplier: nextMultiplier, reason: 'coop' })
      playSound('bigwin')
      finish(payout, true, `Coop reached at ${formatMultiplier(nextMultiplier)}.`)
      return
    }
    setMessage(`Lane ${nextLane + 1} clear. Current return ${formatCredits(stake * nextMultiplier)}.`)
  }

  const cashOut = () => {
    if (!active || laneIndex < 0) return
    const payout = stake * multiplier
    creditReturn(payout, 'chickencross', { difficulty, multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Crossing secured at ${formatMultiplier(multiplier)}.`)
  }

  return <GameWorkspace game="chickencross" onPlay={start} activeRound={active} onCashOut={cashOut} results={results} betDockChildren={<p className="text-xs text-slate-500">Each clear lane raises the practice-credit return. Difficulty changes hazard density.</p>}>
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold-400/20 bg-black/20 p-4">
        <div><p className="text-xs uppercase tracking-[.24em] text-gold-300">Chicken Cross</p><p className="mt-1 text-sm text-slate-400">Hop across seven lanes while the multiplier climbs.</p></div>
        <div className="text-right"><p className="text-xs text-slate-500">Current</p><p className="text-2xl font-black text-gold-200">{formatMultiplier(multiplier)}</p></div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{(Object.keys(SETTINGS) as Difficulty[]).map(item => <button type="button" key={item} onClick={() => !active && setDifficulty(item)} className={`rounded-xl border px-3 py-2 text-xs font-bold ${difficulty === item ? 'border-gold-300/60 bg-gold-300/15 text-gold-100' : 'border-white/10 text-slate-400'} disabled:opacity-40`} disabled={active}>{item}</button>)}</div>
      <LaneBoard lanes={lanes} activeLane={Math.max(0, laneIndex + 1)} cashOutLabel={active ? `Cash Out ${formatMultiplier(multiplier)}` : 'Cash Out'} onCashOut={active && laneIndex >= 0 ? cashOut : undefined} onLaneClick={(index) => { if (active && index === laneIndex + 1) hop() }} />
      <button type="button" onClick={hop} disabled={!active} className="mx-auto block rounded-xl bg-gold-300 px-5 py-3 text-sm font-black text-obsidian-950 disabled:opacity-40">Hop Next Lane</button>
      <p className="text-center text-sm text-slate-400" aria-live="polite">{message}</p>
    </div>
  </GameWorkspace>
}
