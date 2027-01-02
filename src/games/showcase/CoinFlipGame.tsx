import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Flame } from 'lucide-react'
import { PixiCoinFlip, type CoinFace } from '../../engines/showcase'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextFloat, nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

const STREAK_RUNGS = [1, 2, 3, 4, 5, 6] as const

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
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const autoModeRef = useRef(false)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const stepMultiplier = oddsPayoutMultiplier(1.85, 0.98, oddsMode)
  const effectiveWinChance = oddsWinChance(0.5, oddsMode)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const flip = useCallback(() => {
    const wonFlip = nextFloat('coinflip:outcome') < effectiveWinChance
    const nextFace: CoinFace = wonFlip ? choice : choice === 'heads' ? 'tails' : 'heads'
    setFace(nextFace)
    setLanded(false)
    setSpinning(true)
    setRoundKey((value) => value + 1)
    playSound('flip')
  }, [choice, effectiveWinChance])

  const startRound = useCallback(
    (amount: number, isAuto: boolean) => {
      if (active || !placeStake(amount, 'coinflip')) return false
      setBigWin(null)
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
      const nextMultiplier = Number((multiplier * stepMultiplier).toFixed(2))
      setStreak(nextStreak)
      setMultiplier(nextMultiplier)
      playSound('win')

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
    [choice, creditReturn, multiplier, stake, stepMultiplier, streak],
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
    if (multiplier >= getBigWinThreshold('coinflip')) {
      setBigWin({ amount: payout, multiplier })
      playSound('bigwin')
    } else {
      playSound('cashout')
    }
  }, [active, choice, creditReturn, landed, multiplier, stake, streak])

  const canCashOut = active && !spinning && landed && multiplier > 1

  useGameSpacebar(
    () => {
      if (bigWin) {
        setBigWin(null)
        return
      }
      if (canCashOut) {
        cashOut()
        return
      }
      if (!active) {
        onPlay(readDockStake('coinflip', lastStakeRef.current))
      }
    },
    Boolean(bigWin) || !active || canCashOut,
    {
      onShiftTrigger: () => {
        if (active && !spinning && landed) flip()
      },
    },
  )

  return (
    <GameWorkspace
      game="coinflip"
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      activeRound={active}
      onCashOut={canCashOut ? cashOut : undefined}
      expectedMultiplier={active ? round2(multiplier * stepMultiplier) : stepMultiplier}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Pick Side</span>
          <div className="grid grid-cols-2 gap-1.5">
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
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-extrabold capitalize transition ${
                  choice === item
                    ? item === 'heads'
                      ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00]'
                      : 'border-[#22d3ee] bg-[#22d3ee]/15 text-[#67e8f9]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                <img
                  src={item === 'heads' ? '/assets/games/coin/coin-heads.webp' : '/assets/games/coin/coin-tails.webp'}
                  alt=""
                  aria-hidden="true"
                  className="h-4 w-4 object-contain"
                  draggable={false}
                />
                {item}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-black text-[var(--accent-gold)] tabular-nums">
            {active ? `${multiplier.toFixed(2)}× · ${streak} Streak` : `Side: ${choice.toUpperCase()} · ${stepMultiplier.toFixed(2)}×`}
          </span>

          <div
            aria-label="Recent coinflip outcomes"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto"
          >
            {results.slice(0, 8).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Glowing Streak Multiplier Ladder */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-extrabold uppercase tracking-wider text-[var(--accent-gold)]">
              <Flame className="h-3.5 w-3.5" /> Streak Multiplier Ladder
            </span>
            <span className="font-bold text-[var(--text-muted)] tabular-nums">{stepMultiplier.toFixed(2)}× per consecutive hit</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
            {STREAK_RUNGS.map((rung) => {
              const rungMult = Number(Math.pow(stepMultiplier, rung).toFixed(2))
              const hit = streak >= rung
              const nextUp = active && streak + 1 === rung
              return (
                <motion.div
                  key={rung}
                  animate={hit ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                  className={`rounded-xl border px-2 py-1.5 text-center transition ${
                    hit
                      ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701] shadow-[0_0_14px_rgba(0,231,1,0.25)]'
                      : nextUp
                        ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  <span className="block text-[9px] font-bold uppercase opacity-75">Hit {rung}</span>
                  <span className="text-xs font-black tabular-nums">{rungMult.toFixed(2)}×</span>
                </motion.div>
              )
            })}
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[#071018] shadow-[0_18px_46px_rgba(0,0,0,0.45)]">
          <PixiCoinFlip key={roundKey} face={face} spinning={spinning} durationMs={turboMode ? 360 : 1200} onLand={onLand} />
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={!active || spinning || !landed}
            onClick={flip}
            className="stake-cta-primary rounded-xl px-6 py-2.5 text-sm font-black disabled:opacity-40"
          >
            Flip Again
          </button>
          <button
            type="button"
            disabled={!canCashOut}
            onClick={cashOut}
            className={`rounded-xl border px-6 py-2.5 text-sm font-black transition ${
              canCashOut
                ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)] hover:bg-[var(--accent-gold)]/30'
                : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-muted)] disabled:opacity-40'
            }`}
          >
            Collect {multiplier.toFixed(2)}×
          </button>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="coinflip"
        gameTitle="Coinflip"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
