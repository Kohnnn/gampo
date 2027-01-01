import { useCallback, useState } from 'react'
import { PixiCoinFlip, type CoinFace } from '../../engines/showcase'
import { GameWorkspace } from '../../ui'
import { nextFloat, nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { coinFlipOutcome, coinFlipStreakMultiplier } from '../../core/gameMath'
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
    const nextFace: CoinFace = coinFlipOutcome(nextFloat('coinflip:outcome'))
    setFace(nextFace)
    setLanded(false)
    setSpinning(true)
    setRoundKey((value) => value + 1)
    playSound('flip')
  }, [])

  const onPlay = useCallback(
    (amount: number) => {
      if (!placeStake(amount, 'coinflip')) return
      setStake(amount)
      setStreak(0)
      setMultiplier(1)
      setActive(true)
      flip()
    },
    [flip, placeStake],
  )

  const onLand = useCallback(
    (landedFace: CoinFace) => {
      setSpinning(false)
      setLanded(true)
      if (landedFace !== choice) {
        setActive(false)
        setStreak(0)
        setMultiplier(1)
        playSound('lose')
        const receipt = nextRoll('coinflip')
        const result: BetResult = {
          id: `coinflip-${receipt.nonce}`,
          game: 'coinflip',
          stake,
          payout: 0,
          net: -stake,
          multiplier: 0,
          won: false,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: { choice, landedFace },
        }
        setResults((current) => [result, ...current].slice(0, 8))
        return
      }
      const nextStreak = streak + 1
      const nextMultiplier = coinFlipStreakMultiplier(nextStreak)
      setStreak(nextStreak)
      setMultiplier(nextMultiplier)
      playSound('win')
    },
    [choice, stake, streak],
  )

  const cashOut = useCallback(() => {
    if (!active || !landed || multiplier <= 1) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'coinflip', { streak, multiplier, choice })
    const receipt = nextRoll('coinflip:cashout')
    const result: BetResult = {
      id: `coinflip-cash-${receipt.nonce}`,
      game: 'coinflip',
      stake,
      payout,
      net: payout - stake,
      multiplier,
      won: true,
      nonce: receipt.nonce,
      roll: receipt.roll,
      fairness: receipt,
      createdAt: Date.now(),
      meta: { choice, streak, cashOut: true },
    }
    setResults((current) => [result, ...current].slice(0, 8))
    setActive(false)
    setLanded(false)
    playSound('cashout')
  }, [active, choice, creditReturn, landed, multiplier, stake, streak])

  const canCashOut = active && !spinning && landed && multiplier > 1

  return (
    <GameWorkspace
      game="coinflip"
      onPlay={onPlay}
      activeRound={active}
      onCashOut={canCashOut ? cashOut : undefined}
      results={results}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[.2em] text-gold-300">Streak multiplier</p>
            <h2 className="text-2xl font-black text-white">
              {active ? `${multiplier.toFixed(2)}x · ${streak} correct` : 'Pick a face and place a practice bet'}
            </h2>
          </div>
          <div className="flex gap-2">
            {(['heads', 'tails'] as CoinFace[]).map((item) => (
              <button
                key={item}
                type="button"
                disabled={active}
                onClick={() => {
                  if (!active) {
                    setChoice(item)
                    setFace(item)
                    playSound('click')
                  }
                }}
                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-semibold capitalize transition ${
                  choice === item
                    ? 'border-gold-300/80 bg-gold-300/15 text-gold-100 shadow-[0_0_16px_rgba(245,196,81,0.2)]'
                    : 'border-white/10 bg-black/20 text-slate-400 hover:border-white/25 hover:text-white'
                } disabled:opacity-50`}
              >
                <img
                  src={item === 'heads' ? '/assets/games/coin/coin-heads.webp' : '/assets/games/coin/coin-tails.webp'}
                  alt=""
                  aria-hidden="true"
                  className="h-5 w-5 object-contain"
                  draggable={false}
                />
                {item}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-gold-400/20 bg-[#060a0e] shadow-[0_18px_46px_rgba(0,0,0,0.45)]">
          <PixiCoinFlip key={roundKey} face={face} spinning={spinning} onLand={onLand} />
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={!active || spinning || !landed}
            onClick={flip}
            className="rounded-xl border border-emerald-300/50 bg-emerald-400/15 px-5 py-2.5 text-sm font-bold text-emerald-100 transition hover:bg-emerald-400/25 disabled:opacity-40"
          >
            Flip Again
          </button>
          <button
            type="button"
            disabled={!canCashOut}
            onClick={cashOut}
            className={`rounded-xl border px-5 py-2.5 text-sm font-black transition ${
              canCashOut
                ? 'border-gold-300 bg-gold-400/25 text-gold-100 shadow-[0_0_20px_rgba(245,196,81,0.3)] hover:bg-gold-400/35'
                : 'border-gold-300/30 bg-gold-300/10 text-gold-200/60 disabled:opacity-40'
            }`}
          >
            Cash Out {multiplier.toFixed(2)}x
          </button>
        </div>
      </div>
    </GameWorkspace>
  )
}
