import { useCallback, useMemo, useState } from 'react'
import { PixiPlinkoBoard, type PlinkoRisk } from '../../engines/showcase'
import { GameWorkspace } from '../../ui'
import { nextInt, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

const risks: PlinkoRisk[] = ['low', 'medium', 'high']
const ladders: Record<PlinkoRisk, number[]> = {
  low: [1.4, 1.15, 1, 0.85, 0.7, 0.85, 1, 1.15, 1.4],
  medium: [5, 2, 1.4, 0.9, 0.5, 0.9, 1.4, 2, 5],
  high: [15, 5, 2, 0.5, 0.2, 0.5, 2, 5, 15],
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
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const multipliers = ladders[risk]

  const onPlay = useCallback((amount: number) => {
    const total = amount * balls
    if (!placeStake(total, 'plinko')) return
    setStake(amount)
    setRemaining(balls)
    setRunning(true)
    setRoundKey((value) => value + 1)
    setTargetBucket(nextInt(`plinko:bucket:${Date.now()}`, multipliers.length))
    playSound('chip')
  }, [balls, multipliers.length, placeStake])

  const onBucket = useCallback((bucket: number, multiplier: number) => {
    setLastMultiplier(multiplier)
    playSound(multiplier >= 2 ? 'win' : 'tick')
    const nextRemaining = remaining - 1
    const payout = stake * multiplier
    creditReturn(payout, 'plinko', { risk, rows, bucket, multiplier })
    const receipt = nextRoll('plinko')
    const result: BetResult = { id: `plinko-${receipt.nonce}`, game: 'plinko', stake, payout, net: payout - stake, multiplier, won: payout >= stake, nonce: receipt.nonce, roll: receipt.roll, fairness: receipt, createdAt: Date.now(), meta: { risk, rows, bucket } }
    setResults((current) => [result, ...current].slice(0, 8))
    if (nextRemaining > 0) {
      setRemaining(nextRemaining)
      setRoundKey((value) => value + 1)
      setTargetBucket(nextInt(`plinko:bucket:${receipt.nonce}`, multipliers.length))
    } else {
      setRemaining(0)
      setRunning(false)
    }
  }, [creditReturn, remaining, risk, rows, stake, multipliers.length])

  const bucketStrip = useMemo(() => multipliers.map((value, index) => ({ value, index })), [multipliers])
  return <GameWorkspace game="plinko" onPlay={onPlay} results={results} activeRound={running}>
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs uppercase tracking-[.2em] text-emerald-300">Peg path laboratory</p><h2 className="text-xl font-bold">{lastMultiplier ? `${lastMultiplier.toFixed(2)}x landed` : 'Choose a risk profile'}</h2></div><div className="flex gap-1 rounded-xl border border-white/10 bg-black/20 p-1">{risks.map((item) => <button key={item} type="button" onClick={() => !running && setRisk(item)} className={`rounded-lg px-3 py-2 text-xs capitalize ${risk === item ? 'bg-emerald-400/20 text-emerald-200' : 'text-slate-400'}`}>{item}</button>)}</div></div>
      <div className="flex flex-wrap gap-2 text-xs text-slate-400"><label className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2">Rows<select value={rows} onChange={(event) => setRows(Number(event.target.value))} disabled={running} className="bg-transparent text-white"><option value={8}>8</option><option value={10}>10</option><option value={12}>12</option><option value={14}>14</option><option value={16}>16</option></select></label><label className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2">Balls<select value={balls} onChange={(event) => setBalls(Number(event.target.value))} disabled={running} className="bg-transparent text-white"><option value={1}>1</option><option value={3}>3 rapid</option><option value={5}>5 rapid</option></select></label><span className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-emerald-200">{remaining ? `${remaining} ball${remaining > 1 ? 's' : ''} in flight` : 'Board ready'}</span></div>
      <PixiPlinkoBoard key={`${roundKey}-${risk}-${rows}`} rows={rows} risk={risk} targetBucket={targetBucket} running={running} onBucket={onBucket} />
      <div className="grid grid-cols-9 gap-1">{bucketStrip.map(({ value, index }) => <div key={`${value}-${index}`} className={`rounded-lg border px-1 py-2 text-center text-[11px] font-bold ${index === targetBucket ? 'border-white/60 bg-white/10 text-white' : 'border-white/10 text-slate-400'}`}>{value}x</div>)}</div>
    </div>
  </GameWorkspace>
}
