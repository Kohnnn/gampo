import { useCallback, useRef, useState } from 'react'
import { PixiPlinkoBoard, type PlinkoRisk } from '../../engines/showcase'
import { GameWorkspace } from '../../ui'
import { nextInt, nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

const risks: PlinkoRisk[] = ['low', 'medium', 'high']
const ladders: Record<PlinkoRisk, number[]> = {
  low: [1.4, 1.15, 1, 0.85, 0.7, 0.85, 1, 1.15, 1.4],
  medium: [5, 2, 1.4, 0.9, 0.5, 0.9, 1.4, 2, 5],
  high: [15, 5, 2, 0.5, 0.2, 0.5, 2, 5, 15],
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function PlinkoGame() {
  const [risk, setRisk] = useState<PlinkoRisk>('medium')
  const [rows, setRows] = useState(12)
  const [running, setRunning] = useState(false)
  const [roundKey, setRoundKey] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [stake, setStake] = useState(0)
  const [balls, setBalls] = useState(1)
  const [lastMultiplier, setLastMultiplier] = useState<number | null>(null)
  const [remaining, setRemaining] = useState(0)
  const [targetBucket, setTargetBucket] = useState<number | undefined>()

  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const autoAccRef = useRef({ stake: 0, payout: 0 })

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const multipliers = ladders[risk]
  const maxMultiplier = Math.max(...multipliers)

  const startDrop = useCallback(
    (amount: number) => {
      const total = round2(amount * balls)
      if (running || !placeStake(total, 'plinko')) return false
      lastStakeRef.current = amount
      autoAccRef.current = { stake: total, payout: 0 }
      setStake(amount)
      setRemaining(balls)
      setRunning(true)
      setRoundKey((value) => value + 1)
      setTargetBucket(nextInt(`plinko:bucket:${Date.now()}`, multipliers.length))
      playSound('chip')
      return true
    },
    [balls, multipliers.length, placeStake, running],
  )

  const onPlay = useCallback(
    (amount: number) => {
      startDrop(amount)
    },
    [startDrop],
  )

  const onAutoTick = useCallback(async () => {
    const amount = readDockStake('plinko', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startDrop(amount)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startDrop])

  const onBucket = useCallback(
    (bucket: number, multiplier: number) => {
      setLastMultiplier(multiplier)
      playSound(multiplier >= 2 ? 'win' : 'tick')
      const nextRemaining = remaining - 1
      const payout = round2(stake * multiplier)
      autoAccRef.current.payout = round2(autoAccRef.current.payout + payout)
      creditReturn(payout, 'plinko', { risk, rows, bucket, multiplier })
      const receipt = nextRoll('plinko')
      const result: BetResult = {
        id: `plinko-${receipt.nonce}-${Date.now()}`,
        game: 'plinko',
        stake,
        payout,
        net: round2(payout - stake),
        multiplier,
        won: payout >= stake,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { risk, rows, bucket },
      }
      setResults((current) => [result, ...current].slice(0, 10))
      if (nextRemaining > 0) {
        setRemaining(nextRemaining)
        setRoundKey((value) => value + 1)
        setTargetBucket(nextInt(`plinko:bucket:${receipt.nonce}`, multipliers.length))
      } else {
        setRemaining(0)
        setRunning(false)
        const resolver = autoResolveRef.current
        if (resolver) {
          autoResolveRef.current = null
          const net = round2(autoAccRef.current.payout - autoAccRef.current.stake)
          resolver({ profit: net, won: net >= 0 })
        }
      }
    },
    [creditReturn, remaining, risk, rows, stake, multipliers.length],
  )

  return (
    <GameWorkspace
      game="plinko"
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      expectedMultiplier={maxMultiplier}
      results={results}
      activeRound={running}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#00e701]">Peg Path Laboratory</p>
            <h2 className="text-xl font-black text-white">
              {lastMultiplier ? `${lastMultiplier.toFixed(2)}× landed` : 'Choose a risk profile'}
            </h2>
          </div>
          <div className="flex gap-1 rounded-xl border border-[#2f4553] bg-[#0f212e] p-1">
            {risks.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => !running && setRisk(item)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold capitalize transition ${
                  risk === item ? 'bg-[#00e701]/20 text-[#00e701]' : 'text-[#b1bad3] hover:text-white'
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 text-xs text-[#b1bad3]">
          <label className="flex items-center gap-2 rounded-lg border border-[#2f4553] bg-[#0f212e] px-3 py-2">
            Rows
            <select
              value={rows}
              onChange={(event) => setRows(Number(event.target.value))}
              disabled={running}
              className="bg-transparent font-bold text-white"
            >
              <option value={8}>8</option>
              <option value={10}>10</option>
              <option value={12}>12</option>
              <option value={14}>14</option>
              <option value={16}>16</option>
            </select>
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-[#2f4553] bg-[#0f212e] px-3 py-2">
            Balls
            <select
              value={balls}
              onChange={(event) => setBalls(Number(event.target.value))}
              disabled={running}
              className="bg-transparent font-bold text-white"
            >
              <option value={1}>1</option>
              <option value={3}>3 rapid</option>
              <option value={5}>5 rapid</option>
            </select>
          </label>
          <span className="rounded-lg border border-[#00e701]/30 bg-[#00e701]/10 px-3 py-2 font-bold text-[#00e701]">
            {remaining ? `${remaining} ball${remaining > 1 ? 's' : ''} in flight` : 'Board ready'}
          </span>
        </div>
        <PixiPlinkoBoard
          key={`${roundKey}-${risk}-${rows}`}
          rows={rows}
          risk={risk}
          targetBucket={targetBucket}
          running={running}
          turbo={turboMode}
          onBucket={onBucket}
        />
      </div>
    </GameWorkspace>
  )
}
