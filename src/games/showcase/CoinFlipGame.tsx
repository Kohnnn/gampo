import { useCallback, useState } from 'react'
import { PixiCoinFlip, type CoinFace } from '../../engines/showcase'
import { GameWorkspace } from '../../ui'
import { nextFloat, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

export function CoinFlipGame() {
  const [choice, setChoice] = useState<CoinFace>('heads')
  const [face, setFace] = useState<CoinFace>('heads')
  const [spinning, setSpinning] = useState(false)
  const [roundKey, setRoundKey] = useState(0)
  const [active, setActive] = useState(false)
  const [landed, setLanded] = useState(false)
  const [streak, setStreak] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [stake, setStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)

  const flip = useCallback(() => {
    const nextFace: CoinFace = nextFloat('coinflip:outcome') >= 0.5 ? 'heads' : 'tails'
    setFace(nextFace)
    setLanded(false)
    setSpinning(true)
    setRoundKey((value) => value + 1)
    playSound('flip')
  }, [])
  const onPlay = useCallback((amount: number) => {
    if (!placeStake(amount, 'coinflip')) return
    setStake(amount)
    setStreak(0)
    setMultiplier(1)
    setActive(true)
    flip()
  }, [flip, placeStake])
  const onLand = useCallback((landedFace: CoinFace) => {
    setSpinning(false)
    setLanded(true)
    if (landedFace !== choice) {
      setActive(false)
      setStreak(0)
      setMultiplier(1)
      playSound('lose')
      const receipt = nextRoll('coinflip')
      const result: BetResult = { id: `coinflip-${receipt.nonce}`, game: 'coinflip', stake, payout: 0, net: -stake, multiplier: 0, won: false, nonce: receipt.nonce, roll: receipt.roll, fairness: receipt, createdAt: Date.now(), meta: { choice, landedFace } }
      setResults((current) => [result, ...current].slice(0, 8))
      return
    }
    const nextStreak = streak + 1
    const nextMultiplier = Number((multiplier * 1.85).toFixed(2))
    setStreak(nextStreak)
    setMultiplier(nextMultiplier)
    playSound('win')
  }, [choice, multiplier, stake, streak])
  const cashOut = useCallback(() => {
    if (!active || !landed || multiplier <= 1) return
    const payout = stake * multiplier
    creditReturn(payout, 'coinflip', { streak, multiplier, choice })
    const receipt = nextRoll('coinflip:cashout')
    const result: BetResult = { id: `coinflip-cash-${receipt.nonce}`, game: 'coinflip', stake, payout, net: payout - stake, multiplier, won: true, nonce: receipt.nonce, roll: receipt.roll, fairness: receipt, createdAt: Date.now(), meta: { choice, streak, cashOut: true } }
    setResults((current) => [result, ...current].slice(0, 8))
    setActive(false)
    setLanded(false)
    playSound('cashout')
  }, [active, choice, creditReturn, landed, multiplier, stake, streak])
  return <GameWorkspace game="coinflip" onPlay={onPlay} activeRound={active} onCashOut={cashOut} results={results}>
    <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs uppercase tracking-[.2em] text-gold-300">Streak multiplier</p><h2 className="text-2xl font-black">{active ? `${multiplier.toFixed(2)}x · ${streak} correct` : 'Pick a face and place a bet'}</h2></div><div className="flex gap-2">{(['heads', 'tails'] as CoinFace[]).map((item) => <button key={item} type="button" onClick={() => !active && setChoice(item)} className={`rounded-xl border px-4 py-2 text-sm capitalize ${choice === item ? 'border-gold-300/70 bg-gold-300/15 text-gold-100' : 'border-white/10 text-slate-400'}`}>{item}</button>)}</div></div><PixiCoinFlip key={roundKey} face={face} spinning={spinning} onLand={onLand}/><div className="flex flex-wrap items-center justify-center gap-2"><button type="button" disabled={!active || spinning || !landed} onClick={flip} className="rounded-xl border border-emerald-300/40 bg-emerald-300/10 px-4 py-2 text-sm text-emerald-200 disabled:opacity-40">Flip Again</button><button type="button" disabled={!active || spinning || !landed || multiplier <= 1} onClick={cashOut} className="rounded-xl border border-gold-300/50 bg-gold-300/10 px-4 py-2 text-sm text-gold-100 disabled:opacity-40">Cash Out {multiplier.toFixed(2)}x</button></div></div>
  </GameWorkspace>
}
