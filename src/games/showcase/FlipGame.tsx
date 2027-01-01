import { useCallback, useMemo, useState } from 'react'
import { PixiCoinFlip, type CoinFace } from '../../engines/showcase'
import { GameWorkspace } from '../../ui'
import { nextFloat, nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { coinFlipOutcome, flipTargetMultiplier } from '../../core/gameMath'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

export function FlipGame() {
  const [coins, setCoins] = useState(3)
  const [target, setTarget] = useState(2)
  const [outcomes, setOutcomes] = useState<CoinFace[]>([])
  const [spinning, setSpinning] = useState(false)
  const [roundKey, setRoundKey] = useState(0)
  const [stake, setStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [message, setMessage] = useState('Set a target heads count')
  const [resolved, setResolved] = useState(false)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)

  const multiplier = useMemo(() => flipTargetMultiplier(coins, target), [coins, target])
  const onPlay = useCallback((amount: number) => {
    if (spinning || !placeStake(amount, 'flip')) return
    const nextOutcomes = Array.from({ length: coins }, (_, index) => coinFlipOutcome(nextFloat(`flip:coin:${index}`)))
    setOutcomes(nextOutcomes)
    setStake(amount)
    setResolved(false)
    setMessage('Coins in motion…')
    setSpinning(true)
    setRoundKey((value) => value + 1)
    playSound('flip')
  }, [coins, placeStake, spinning])
  const onLand = useCallback(() => {
    const heads = outcomes.filter((item) => item === 'heads').length
    const won = heads === target
    const payout = won ? round2(stake * multiplier) : 0
    if (won) {
      creditReturn(payout, 'flip', { coins, target, heads, multiplier })
      setMessage(`${heads}/${coins} heads · ${multiplier.toFixed(2)}x return`)
      playSound('win')
    } else {
      setMessage(`${heads}/${coins} heads · target was ${target}`)
      playSound('lose')
    }
    const receipt = nextRoll('flip')
    const result: BetResult = { id: `flip-${receipt.nonce}`, game: 'flip', stake, payout, net: round2(payout - stake), multiplier: won ? multiplier : 0, won, nonce: receipt.nonce, roll: receipt.roll, fairness: receipt, createdAt: Date.now(), meta: { coins, target, heads } }
    setResults((current) => [result, ...current].slice(0, 8))
    setResolved(true)
    setSpinning(false)
  }, [coins, creditReturn, multiplier, outcomes, stake, target])
  const visualFace = outcomes[0] ?? 'heads'
  return <GameWorkspace game="flip" onPlay={onPlay} activeRound={spinning} results={results}>
    <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs uppercase tracking-[.2em] text-emerald-300">Multi-coin target</p><h2 className="text-2xl font-black">{message}</h2></div><div className="flex flex-wrap gap-2 text-xs"><label className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-slate-400">Coins<select value={coins} onChange={(event) => { const value = Number(event.target.value); setCoins(value); setTarget((current) => Math.min(current, value)) }} disabled={spinning} className="bg-transparent text-white">{Array.from({ length: 10 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label><label className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-slate-400">Target heads<select value={target} onChange={(event) => setTarget(Number(event.target.value))} disabled={spinning} className="bg-transparent text-white">{Array.from({ length: coins + 1 }, (_, index) => <option key={index} value={index}>{index}</option>)}</select></label><span className="rounded-lg border border-gold-300/20 bg-gold-300/10 px-3 py-2 text-gold-100">Exact hit {multiplier.toFixed(2)}x</span></div></div><PixiCoinFlip key={roundKey} face={visualFace} spinning={spinning} onLand={onLand}/><div className="flex flex-wrap justify-center gap-2">{outcomes.map((item, index) => <span key={`${item}-${index}`} className={`rounded-full border px-3 py-1 text-xs font-bold uppercase ${resolved ? item === 'heads' ? 'border-gold-300/50 bg-gold-300/10 text-gold-100' : 'border-slate-300/30 bg-slate-300/10 text-slate-300' : 'border-white/10 text-slate-500'}`}>Coin {index + 1} · {resolved ? item : '…'}</span>)}</div></div>
  </GameWorkspace>
}
