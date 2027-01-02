import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Coins, Flame, Trophy } from 'lucide-react'
import confetti from 'canvas-confetti'
import { PixiCoinFlip, type CoinFace } from '../../engines/showcase'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextFloat, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsBoostedRtp, oddsModeStore, oddsWinChance } from '../../core/oddsModeStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

const LADDER_STEPS = [1, 2, 3, 4, 5, 6, 7, 8] as const

function streakMultiplier(wins: number, rtp = 0.98): number {
  if (wins <= 0) return 1
  return round2(rtp * Math.pow(2, wins))
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-flip') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function FlipGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const effectiveRtp = oddsBoostedRtp(0.98, oddsMode)
  const effectiveWinChance = oddsWinChance(0.5, oddsMode)

  const [choice, setChoice] = useState<CoinFace>('heads')
  const [face, setFace] = useState<CoinFace>('heads')
  const [spinning, setSpinning] = useState(false)
  const [roundKey, setRoundKey] = useState(0)
  const [active, setActive] = useState(false)
  const [landed, setLanded] = useState(false)
  const [streak, setStreak] = useState(0)
  const [stake, setStake] = useState(0)
  const [streakHistory, setStreakHistory] = useState<CoinFace[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const autoModeRef = useRef(false)
  const activeChoiceRef = useRef<CoinFace>('heads')

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const currentMultiplier = useMemo(() => streakMultiplier(streak, effectiveRtp), [effectiveRtp, streak])
  const nextMultiplier = useMemo(() => streakMultiplier(streak + 1, effectiveRtp), [effectiveRtp, streak])
  const expectedMult = active ? nextMultiplier : streakMultiplier(1, effectiveRtp)

  const triggerFlip = useCallback(
    (pickedFace: CoinFace) => {
      activeChoiceRef.current = pickedFace
      const wonToss = nextFloat(`flip:toss:${Date.now()}`) < effectiveWinChance
      const nextOutcome: CoinFace = wonToss ? pickedFace : pickedFace === 'heads' ? 'tails' : 'heads'
      setFace(nextOutcome)
      setLanded(false)
      setSpinning(true)
      setRoundKey((k) => k + 1)
      playSound('flip')
    },
    [effectiveWinChance],
  )

  const startRound = useCallback(
    (amount: number, isAuto: boolean) => {
      if (active || spinning || !placeStake(amount, 'flip')) return false
      setBigWin(null)
      lastStakeRef.current = amount
      autoModeRef.current = isAuto
      setStake(amount)
      setStreak(0)
      setStreakHistory([])
      setActive(true)
      triggerFlip(choice)
      return true
    },
    [active, choice, placeStake, spinning, triggerFlip],
  )

  const onPlay = useCallback(
    (amount: number) => {
      startRound(amount, false)
    },
    [startRound],
  )

  const onAutoTick = useCallback(async () => {
    const amount = readDockStake(lastStakeRef.current)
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
      setStreakHistory((prev) => [...prev, landedFace].slice(-10))

      const picked = activeChoiceRef.current
      if (landedFace !== picked) {
        setActive(false)
        setStreak(0)
        playSound('lose')
        const receipt = nextRoll('flip')
        const result: BetResult = {
          id: `flip-${Date.now()}-${receipt.nonce}`,
          game: 'flip',
          stake,
          payout: 0,
          net: -stake,
          multiplier: 0,
          won: false,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: { choice: picked, landedFace, streak },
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
      const mult = streakMultiplier(nextStreak, effectiveRtp)
      setStreak(nextStreak)
      playSound(nextStreak >= 3 ? 'bigwin' : 'win')

      if (autoModeRef.current && autoResolveRef.current) {
        const payout = round2(stake * mult)
        const net = round2(payout - stake)
        creditReturn(payout, 'flip', { choice: picked, streak: nextStreak, multiplier: mult, auto: true })
        const receipt = nextRoll('flip:auto')
        const result: BetResult = {
          id: `flip-auto-${Date.now()}-${receipt.nonce}`,
          game: 'flip',
          stake,
          payout,
          net,
          multiplier: mult,
          won: true,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: { choice: picked, streak: nextStreak, auto: true },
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
    [creditReturn, effectiveRtp, stake, streak],
  )

  const cashOut = useCallback(() => {
    if (!active || spinning || streak <= 0) return
    const payout = round2(stake * currentMultiplier)
    creditReturn(payout, 'flip', { streak, multiplier: currentMultiplier })
    const receipt = nextRoll('flip:cashout')
    const result: BetResult = {
      id: `flip-cash-${Date.now()}-${receipt.nonce}`,
      game: 'flip',
      stake,
      payout,
      net: round2(payout - stake),
      multiplier: currentMultiplier,
      won: true,
      nonce: receipt.nonce,
      roll: receipt.roll,
      fairness: receipt,
      createdAt: Date.now(),
      meta: { streak, multiplier: currentMultiplier, cashOut: true },
    }
    setResults((current) => [result, ...current].slice(0, 10))
    setActive(false)
    setLanded(false)
    setStreak(0)
    if (currentMultiplier >= getBigWinThreshold('flip')) {
      setBigWin({ amount: payout, multiplier: currentMultiplier })
      playSound('bigwin')
    } else {
      playSound('cashout')
      if (currentMultiplier >= 3.9) {
        confetti({ particleCount: 85, spread: 70, origin: { y: 0.55 } })
      }
    }
  }, [active, creditReturn, currentMultiplier, spinning, stake, streak])

  const canFlipAgain = active && !spinning && landed
  const canCashOut = active && !spinning && streak > 0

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
      if (!active && !spinning) {
        onPlay(readDockStake(lastStakeRef.current))
      }
    },
    Boolean(bigWin) || (!active && !spinning) || canCashOut,
    {
      onShiftTrigger: () => {
        if (canFlipAgain) triggerFlip(choice)
      },
    },
  )

  return (
    <GameWorkspace
      game="flip"
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      activeRound={active}
      onCashOut={canCashOut ? cashOut : undefined}
      expectedMultiplier={expectedMult}
      results={results}
      betDockChildren={
        <div className="space-y-2.5">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Choose Side</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(['heads', 'tails'] as CoinFace[]).map((side) => (
              <button
                key={side}
                type="button"
                disabled={spinning}
                onClick={() => {
                  setChoice(side)
                  if (!active) setFace(side)
                  playSound('click')
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-extrabold capitalize transition ${
                  choice === side
                    ? side === 'heads'
                      ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00]'
                      : 'border-[#22d3ee] bg-[#22d3ee]/15 text-[#67e8f9]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                } disabled:opacity-45`}
              >
                <img
                  src={side === 'heads' ? '/assets/games/coin/coin-heads.webp' : '/assets/games/coin/coin-tails.webp'}
                  alt=""
                  aria-hidden="true"
                  className="h-4 w-4 object-contain"
                />
                {side}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="no-scrollbar flex min-h-[26px] items-center justify-end gap-1.5 overflow-x-auto">
          {results.length === 0 ? (
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">
              Recent flips appear here
            </span>
          ) : (
            results.slice(0, 8).map((item) => (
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
            ))
          )}
        </div>

        {/* Top Climbing Multiplier Ladder */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold uppercase tracking-wider text-[var(--accent-gold)]">
              <Flame className="h-3.5 w-3.5" /> Streak Multiplier Ladder
            </span>
            <span className="font-bold text-[var(--text-secondary)] tabular-nums">
              {streak > 0 ? `Streak ${streak} · ${formatMultiplier(currentMultiplier)}` : `Next Win: ${formatMultiplier(streakMultiplier(1, effectiveRtp))}`}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
            {LADDER_STEPS.map((step) => {
              const mult = streakMultiplier(step, effectiveRtp)
              const reached = streak >= step
              const isNext = active && streak + 1 === step
              return (
                <motion.div
                  key={step}
                  animate={reached ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                  className={`rounded-xl border px-1.5 py-2 text-center transition ${
                    reached
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] shadow-[0_0_14px_rgba(0,231,1,0.22)]'
                      : isNext
                        ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  <span className="block text-[9px] font-bold uppercase opacity-75">#{step}</span>
                  <span className="text-xs font-black tabular-nums">{mult.toFixed(2)}×</span>
                </motion.div>
              )
            })}
          </div>
        </div>

        {/* 3D Metallic Spinning Coin Stage */}
        <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[#071018] shadow-2xl">
          <PixiCoinFlip
            key={roundKey}
            face={face}
            spinning={spinning}
            durationMs={turboMode ? 380 : 1150}
            onLand={onLand}
          />

          <AnimatePresence>
            {streak > 0 && active && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="pointer-events-none absolute right-4 top-4 flex items-center gap-1.5 rounded-xl border border-[var(--accent-primary)]/60 bg-[var(--bg-panel)]/90 px-3 py-1.5 backdrop-blur"
              >
                <Trophy className="h-4 w-4 text-[var(--accent-gold)]" />
                <span className="text-sm font-black text-[var(--accent-primary)] tabular-nums">
                  {formatMultiplier(currentMultiplier)}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Action Row: Flip Heads / Flip Tails / Live Cash Out */}
        <div className="grid gap-2.5 sm:grid-cols-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            disabled={!canFlipAgain}
            onClick={() => {
              setChoice('heads')
              triggerFlip('heads')
            }}
            className="flex items-center justify-center gap-2 rounded-xl border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/15 px-4 py-3 text-sm font-black text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/25 disabled:opacity-40"
          >
            Flip Heads ({formatMultiplier(nextMultiplier)})
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            disabled={!canFlipAgain}
            onClick={() => {
              setChoice('tails')
              triggerFlip('tails')
            }}
            className="flex items-center justify-center gap-2 rounded-xl border border-[#22d3ee]/60 bg-[#22d3ee]/15 px-4 py-3 text-sm font-black text-[#67e8f9] transition hover:bg-[#22d3ee]/25 disabled:opacity-40"
          >
            Flip Tails ({formatMultiplier(nextMultiplier)})
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            disabled={!canCashOut}
            onClick={cashOut}
            className={`flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black transition ${
              canCashOut
                ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_6px_22px_rgba(0,231,1,0.34)] hover:brightness-110'
                : 'border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-muted)] disabled:opacity-45'
            }`}
          >
            <Coins className="h-4 w-4" />
            {canCashOut ? `Cash Out ${formatCredits(round2(stake * currentMultiplier))}` : 'Cash Out'}
          </motion.button>
        </div>

        <div className="flex min-h-[24px] flex-wrap items-center justify-center gap-1.5">
          {streakHistory.length === 0 ? (
            <span className="text-[10px] font-semibold text-[var(--text-muted)]">
              Streak history appears here
            </span>
          ) : (
            streakHistory.map((h, i) => (
              <span
                key={`${h}-${i}`}
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase ${
                  h === 'heads'
                    ? 'border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                    : 'border-[#22d3ee]/50 bg-[#22d3ee]/15 text-[#67e8f9]'
                }`}
              >
                {h}
              </span>
            ))
          )}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="flip"
        gameTitle="Flip"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
