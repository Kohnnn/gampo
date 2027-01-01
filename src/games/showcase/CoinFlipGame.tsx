import { useCallback, useRef, useState } from 'react'
import { PixiCoinFlip, type CoinFace } from '../../engines/showcase'
import { GameWorkspace } from '../../ui'
import { nextFloat, nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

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

  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const autoModeRef = useRef(false)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)

  const flip = useCallback(() => {
    const nextFace: CoinFace = nextFloat('coinflip:outcome') >= 0.5 ? 'heads' : 'tails'
    setFace(nextFace)
    setLanded(false)
    setSpinning(true)
    setRoundKey((value) => value + 1)
    playSound('flip')
  }, [])

  const startRound = useCallback(
    (amount: number, isAuto: boolean) => {
      if (active || !placeStake(amount, 'coinflip')) return false
      lastStakeRef.current = amount
      autoModeRef.current = isAuto
      setStake(amount)
      setStreak(0)
      setMultiplier(1)
      setActive(true)
      flip()
      return true
    },
    [active, flip, placeStake],
  )

  const onPlay = useCallback(
    (amount: number) => {
      startRound(amount, false)
    },
    [startRound],
  )

  const onAutoTick = useCallback(async () => {
    const amount = readDockStake('coinflip', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startRound(amount, true)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startRound])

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
          id: `coinflip-${receipt.nonce}-${Date.now()}`,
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
        setResults((current) => [result, ...current].slice(0, 10))
        if (autoResolveRef.current) {
          const resolve = autoResolveRef.current
          autoResolveRef.current = null
          autoModeRef.current = false
          resolve({ profit: -stake, won: false })
        }
        return
      }

      const nextStreak = streak + 1
      const nextMultiplier = Number((multiplier * 1.85).toFixed(2))
      setStreak(nextStreak)
      setMultiplier(nextMultiplier)
      playSound('win')

      // In Auto-Bet mode, automatically collect single-flip win so Auto-Bet loops cleanly
      if (autoModeRef.current && autoResolveRef.current) {
        const payout = round2(stake * nextMultiplier)
        const net = round2(payout - stake)
        creditReturn(payout, 'coinflip', { streak: nextStreak, multiplier: nextMultiplier, choice, auto: true })
        const receipt = nextRoll('coinflip:auto')
        const result: BetResult = {
          id: `coinflip-auto-${receipt.nonce}-${Date.now()}`,
          game: 'coinflip',
          stake,
          payout,
          net,
          multiplier: nextMultiplier,
          won: true,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: { choice, streak: nextStreak, auto: true },
        }
        setResults((current) => [result, ...current].slice(0, 10))
        setActive(false)
        setLanded(false)
        const resolve = autoResolveRef.current
        autoResolveRef.current = null
        autoModeRef.current = false
        resolve({ profit: net, won: true })
      }
    },
    [choice, creditReturn, multiplier, stake, streak],
  )

  const cashOut = useCallback(() => {
    if (!active || !landed || multiplier <= 1) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'coinflip', { streak, multiplier, choice })
    const receipt = nextRoll('coinflip:cashout')
    const result: BetResult = {
      id: `coinflip-cash-${receipt.nonce}-${Date.now()}`,
      game: 'coinflip',
      stake,
      payout,
      net: round2(payout - stake),
      multiplier,
      won: true,
      nonce: receipt.nonce,
      roll: receipt.roll,
      fairness: receipt,
      createdAt: Date.now(),
      meta: { choice, streak, cashOut: true },
    }
    setResults((current) => [result, ...current].slice(0, 10))
    setActive(false)
    setLanded(false)
    playSound('cashout')
  }, [active, choice, creditReturn, landed, multiplier, stake, streak])

  const canCashOut = active && !spinning && landed && multiplier > 1

  return (
    <GameWorkspace
      game="coinflip"
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      activeRound={active}
      onCashOut={canCashOut ? cashOut : undefined}
      expectedMultiplier={active ? round2(multiplier * 1.85) : 1.85}
      results={results}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#ffce00]">Streak Multiplier</p>
            <h2 className="text-2xl font-black text-white">
              {active ? `${multiplier.toFixed(2)}× · ${streak} correct` : 'Pick a face and place a practice stake'}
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
                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-bold capitalize transition ${
                  choice === item
                    ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00] shadow-[0_0_16px_rgba(255,206,0,0.2)]'
                    : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3] hover:text-white'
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

        <div className="overflow-hidden rounded-2xl border border-[#2f4553] bg-[#060a0e] shadow-[0_18px_46px_rgba(0,0,0,0.45)]">
          <PixiCoinFlip key={roundKey} face={face} spinning={spinning} durationMs={turboMode ? 360 : 1200} onLand={onLand} />
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={!active || spinning || !landed}
            onClick={flip}
            className="rounded-xl bg-[#00e701] px-5 py-2.5 text-sm font-black text-[#0f212e] transition hover:brightness-110 disabled:opacity-40"
          >
            Flip Again
          </button>
          <button
            type="button"
            disabled={!canCashOut}
            onClick={cashOut}
            className={`rounded-xl border px-5 py-2.5 text-sm font-black transition ${
              canCashOut
                ? 'border-[#ffce00] bg-[#ffce00]/20 text-[#ffce00] shadow-[0_0_20px_rgba(255,206,0,0.25)] hover:bg-[#ffce00]/30'
                : 'border-[#2f4553] bg-[#0f212e] text-[#7f94a8] disabled:opacity-40'
            }`}
          >
            Collect {multiplier.toFixed(2)}×
          </button>
        </div>
      </div>
    </GameWorkspace>
  )
}
