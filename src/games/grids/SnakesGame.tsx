import { useMemo, useState } from 'react'
import type { BetResult } from '../../core/types'
import { nextFloat, nextInt, nextRoll, shuffle } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { SNAKES_MULTIPLIERS, snakesStepFromDice } from '../../core/gameMath'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { LaneBoard, type Lane } from '../../engines/grid'

const MULTIPLIERS = SNAKES_MULTIPLIERS

export function SnakesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [position, setPosition] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [viperTiles, setViperTiles] = useState<Set<number>>(new Set())
  const [dice, setDice] = useState<[number, number] | null>(null)
  const [message, setMessage] = useState('Place a practice bet to start the path.')
  const [results, setResults] = useState<BetResult[]>([])
  const balance = useWalletStore(state => state.balance)
  const placeStake = useWalletStore(state => state.placeStake)
  const creditReturn = useWalletStore(state => state.creditReturn)

  const lanes = useMemo<Lane[]>(() => MULTIPLIERS.map((_, index) => {
    const showViper = !active && viperTiles.has(index)
    return {
      label: index === 0 ? 'Start' : index === MULTIPLIERS.length - 1 ? 'Nest' : showViper ? `Viper ${index}` : `Tile ${index}`,
      progress: index <= position ? 1 : 0.12,
      status: index < position ? 'safe' : index === position ? (showViper ? 'hazard' : 'active') : showViper ? 'hazard' : 'locked',
      color: showViper ? 0xf05a63 : index === position ? 0xf2c95c : 0x38dca2,
    }
  }), [active, position, viperTiles])

  const finish = (payout: number, won: boolean, text: string) => {
    const result: BetResult = {
      id: `snakes-${Date.now()}`,
      game: 'snakes',
      stake,
      payout,
      net: payout - stake,
      multiplier: payout / Math.max(0.01, stake),
      won,
      nonce: nextRoll('snakes:result').nonce,
      roll: nextFloat('snakes:result-roll'),
      createdAt: Date.now(),
    }
    setResults(previous => [result, ...previous].slice(0, 8))
    setActive(false)
    setMessage(text)
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'snakes')) return
    setStake(safeStake)
    setPosition(0)
    setMultiplier(1)
    setViperTiles(new Set(shuffle('snakes:vipers', Array.from({ length: MULTIPLIERS.length - 2 }, (_, index) => index + 1)).slice(0, 3)))
    setDice(null)
    setActive(true)
    setMessage('Roll the dice to move across the crystal path.')
    playSound('chip')
  }

  const rollDice = () => {
    if (!active) return
    const first = nextInt('snakes:dice-a', 6) + 1
    const second = nextInt('snakes:dice-b', 6) + 1
    setDice([first, second])
    playSound('tick')
    const nextPosition = Math.min(MULTIPLIERS.length - 1, position + snakesStepFromDice(first, second))
    const viper = viperTiles.has(nextPosition) && nextPosition < MULTIPLIERS.length - 1
    if (viper) {
      playSound('explode')
      finish(0, false, 'A viper tile ended the practice run. Start another path when ready.')
      setPosition(nextPosition)
      return
    }
    const nextMultiplier = MULTIPLIERS[nextPosition]
    setPosition(nextPosition)
    setMultiplier(nextMultiplier)
    if (nextPosition === MULTIPLIERS.length - 1) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'snakes', { multiplier: nextMultiplier, reason: 'nest' })
      playSound('bigwin')
      finish(payout, true, `Nest reached. ${formatCredits(payout)} returned.`)
      return
    }
    setMessage(`Safe tile. Current return ${formatCredits(round2(stake * nextMultiplier))}.`)
  }

  const cashOut = () => {
    if (!active || position === 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'snakes', { multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Path secured at ${formatMultiplier(multiplier)}.`)
  }

  return <GameWorkspace game="snakes" onPlay={start} activeRound={active} onCashOut={cashOut} results={results} betDockChildren={<p className="text-xs text-slate-500">Dice advance several tiles. Viper tiles end the round.</p>}>
    <div className="relative space-y-4">
      <div className="rounded-2xl border border-emerald-400/20 bg-black/20 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-xs uppercase tracking-[.24em] text-emerald-300">Snakes & Multipliers</p><p className="mt-1 text-sm text-slate-400">Roll two dice, climb the path, and choose when to secure your return.</p></div>
          <div className="text-right"><p className="text-xs text-slate-500">Current</p><p className="text-2xl font-black text-emerald-200">{formatMultiplier(multiplier)}</p></div>
        </div>
      </div>
      <LaneBoard lanes={lanes} activeLane={position} cashOutLabel={active ? `Cash Out ${formatMultiplier(multiplier)}` : 'Cash Out'} onCashOut={active && position > 0 ? cashOut : undefined} />
      <div className="flex flex-wrap items-center justify-center gap-3">
        <button type="button" onClick={rollDice} disabled={!active} className="rounded-xl bg-emerald-400 px-5 py-3 text-sm font-black text-obsidian-950 disabled:opacity-40">Roll 2 Dice</button>
        <div className="rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-sm text-slate-300">Dice {dice ? `${dice[0]} + ${dice[1]}` : '—'}</div>
      </div>
      <p className="text-center text-sm text-slate-400" aria-live="polite">{message}</p>
    </div>
  </GameWorkspace>
}
