import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Coins, Flame, Trophy } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { CoinFace } from '../../engines/showcase'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { nextFloat, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsBoostedRtp, oddsModeStore, oddsWinChance } from '../../core/oddsModeStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

const VAULT_CUTIN_MASCOT = '/assets/games/hosts/host-vault-win.webp?v=2120'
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

/** 3D Metallic Gold (Heads) & Obsidian (Tails) Coin Physics Stage (preserve-3d + specular sheen) */
function FlipCoin3DStage({
  face,
  spinning,
  roundKey,
  durationMs,
  onLand,
}: {
  face: CoinFace
  spinning: boolean
  roundKey: number
  durationMs: number
  onLand: (landedFace: CoinFace) => void
}) {
  const onLandRef = useRef(onLand)
  onLandRef.current = onLand

  useEffect(() => {
    if (!spinning || roundKey === 0) return undefined
    const timer = window.setTimeout(() => {
      onLandRef.current(face)
    }, durationMs)
    return () => window.clearTimeout(timer)
  }, [durationMs, face, roundKey, spinning])

  const targetDeg = face === 'heads' ? 0 : 180
  const spinDeg = face === 'heads' ? 1440 : 1620
  const isHeads = face === 'heads'
  const durSec = Math.max(0.28, durationMs / 1000)

  return (
    <div className="relative flex h-[252px] w-full flex-col items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_50%_38%,rgba(251,191,36,0.16)_0%,rgba(12,20,34,0.95)_54%,#050912_100%)] px-4 py-5 [perspective:1200px]">
      <motion.div
        aria-hidden="true"
        animate={
          spinning
            ? { scale: [0.95, 1.24, 0.95], opacity: [0.45, 0.92, 0.45] }
            : { scale: 1, opacity: 0.65 }
        }
        transition={{ duration: spinning ? 0.5 : 2.2, repeat: Infinity, ease: 'easeInOut' }}
        className="pointer-events-none absolute h-52 w-52 rounded-full blur-3xl"
        style={{
          background: isHeads
            ? 'radial-gradient(circle, rgba(251,191,36,0.45) 0%, transparent 72%)'
            : 'radial-gradient(circle, rgba(34,211,238,0.38) 0%, transparent 72%)',
        }}
      />

      <AnimatePresence>
        {!spinning && roundKey > 0 && (
          <motion.div
            key={`flip-impact-${roundKey}`}
            aria-hidden="true"
            initial={{ scale: 0.55, opacity: 0.9 }}
            animate={{ scale: 1.55, opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55, ease: 'easeOut' }}
            className="pointer-events-none absolute h-40 w-40 rounded-full border-2"
            style={{
              borderColor: isHeads ? '#fbbf24' : '#22d3ee',
              boxShadow: isHeads ? '0 0 28px rgba(251,191,36,0.65)' : '0 0 28px rgba(34,211,238,0.65)',
            }}
          />
        )}
      </AnimatePresence>

      <motion.div
        key={`flip-toss-${roundKey}`}
        initial={spinning ? { y: 0, scale: 1 } : false}
        animate={
          spinning
            ? { y: [0, -76, -86, -24, 0], scale: [1, 1.12, 1.15, 1.03, 1] }
            : { y: [0, -4, 0], scale: 1 }
        }
        transition={
          spinning
            ? { duration: durSec, times: [0, 0.35, 0.55, 0.85, 1], ease: [0.22, 1, 0.36, 1] }
            : { duration: 3, repeat: Infinity, ease: 'easeInOut' }
        }
        className="relative z-10 h-40 w-40 [perspective:1200px]"
      >
        <motion.div
          key={`flip-spin-${roundKey}`}
          initial={spinning ? { rotateY: 0, rotateX: 16 } : { rotateY: targetDeg, rotateX: 0 }}
          animate={
            spinning
              ? { rotateY: spinDeg, rotateX: [16, -22, 14, 0] }
              : { rotateY: targetDeg, rotateX: 0 }
          }
          transition={
            spinning
              ? { duration: durSec, ease: [0.16, 1, 0.3, 1] }
              : { duration: 0.35, ease: 'easeOut' }
          }
          style={{ transformStyle: 'preserve-3d' }}
          className="relative h-full w-full [transform-style:preserve-3d]"
        >
          <div
            aria-hidden="true"
            style={{ transform: 'translateZ(-3px)' }}
            className="absolute inset-0 rounded-full border-[5px] border-amber-600/80 bg-gradient-to-b from-amber-300 via-amber-700 to-slate-900"
          />

          {/* 24K Gold Front (Heads) */}
          <div
            style={{ backfaceVisibility: 'hidden', transform: 'translateZ(4px)' }}
            className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden rounded-full border-[5px] border-yellow-200 bg-[radial-gradient(circle_at_30%_26%,#fef9c3_0%,#fbbf24_36%,#b45309_78%,#78350f_100%)] shadow-[0_14px_34px_rgba(0,0,0,0.65),inset_0_3px_10px_rgba(255,255,255,0.85),inset_0_-6px_14px_rgba(120,53,15,0.75)]"
          >
            <div className="pointer-events-none absolute inset-2 rounded-full border border-dashed border-yellow-100/70" />
            <img
              src="/assets/games/coin/coin-heads.webp"
              alt="Gold Heads coin"
              className="relative z-10 h-24 w-24 object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]"
              draggable={false}
            />
            <span className="relative z-10 -mt-1 text-[10px] font-black uppercase tracking-[0.24em] text-yellow-50 drop-shadow">
              HEADS
            </span>
            <motion.span
              aria-hidden="true"
              animate={{ x: ['-140%', '160%'] }}
              transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 1.4, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-y-0 w-14 -skew-x-24 bg-gradient-to-r from-transparent via-white/65 to-transparent"
            />
          </div>

          {/* Obsidian Titanium Back (Tails) */}
          <div
            style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg) translateZ(4px)' }}
            className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden rounded-full border-[5px] border-cyan-300 bg-[radial-gradient(circle_at_30%_26%,#334155_0%,#0f172a_48%,#020617_100%)] shadow-[0_14px_34px_rgba(0,0,0,0.75),inset_0_3px_10px_rgba(103,232,249,0.55),inset_0_-6px_14px_rgba(2,6,23,0.9)]"
          >
            <div className="pointer-events-none absolute inset-2 rounded-full border border-dashed border-cyan-300/60" />
            <img
              src="/assets/games/coin/coin-tails.webp"
              alt="Obsidian Tails coin"
              className="relative z-10 h-24 w-24 object-contain drop-shadow-[0_4px_12px_rgba(34,211,238,0.45)]"
              draggable={false}
            />
            <span className="relative z-10 -mt-1 text-[10px] font-black uppercase tracking-[0.24em] text-cyan-200 drop-shadow">
              TAILS
            </span>
            <motion.span
              aria-hidden="true"
              animate={{ x: ['-140%', '160%'] }}
              transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 1.4, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-y-0 w-14 -skew-x-24 bg-gradient-to-r from-transparent via-cyan-200/45 to-transparent"
            />
          </div>
        </motion.div>
      </motion.div>

      <motion.div
        aria-hidden="true"
        animate={
          spinning
            ? { scaleX: [1, 0.52, 0.48, 0.85, 1], opacity: [0.65, 0.25, 0.22, 0.5, 0.65] }
            : { scaleX: [1, 0.94, 1], opacity: [0.6, 0.5, 0.6] }
        }
        transition={
          spinning
            ? { duration: durSec, times: [0, 0.35, 0.55, 0.85, 1] }
            : { duration: 3, repeat: Infinity, ease: 'easeInOut' }
        }
        className="mt-4 h-3.5 w-32 rounded-full bg-black/80 blur-md"
      />

      <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.22em] text-slate-200">
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: isHeads ? '#fbbf24' : '#22d3ee' }}
        />
        {spinning ? 'Flipping 3D Metallic Coin…' : isHeads ? '24K Gold · Heads' : 'Obsidian · Tails'}
      </div>
    </div>
  )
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
  const [dockStake, setDockStake] = useState(10)
  const [streakHistory, setStreakHistory] = useState<CoinFace[]>([])
  const [sessionFlips, setSessionFlips] = useState<CoinFace[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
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
      triggerHaptic('spinKick')
    },
    [effectiveWinChance],
  )

  const startRound = useCallback(
    (amount: number, isAuto: boolean) => {
      if (active || spinning || !placeStake(amount, 'flip')) return false
      setBigWin(null)
      lastStakeRef.current = amount
      setDockStake(amount)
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
      setSessionFlips((prev) => [landedFace, ...prev].slice(0, 24))

      const picked = activeChoiceRef.current
      if (landedFace !== picked) {
        setActive(false)
        setStreak(0)
        playSound('lose')
        triggerHaptic('tap')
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
      triggerHaptic(nextStreak >= 3 ? 'bigWin' : 'win')

      if (mult >= 8) {
        setCutIn({
          id: `flip-streak-${Date.now()}-${nextStreak}`,
          title: `${mult.toFixed(2)}× FIRE STREAK!`,
          subtitle: `Streak #${nextStreak} · ${formatCredits(round2(stake * mult))}`,
          badge: 'GOLD OVERDRIVE',
          mascotSrc: VAULT_CUTIN_MASCOT,
          accentHex: '#fbbf24',
          secondaryHex: '#0e7490',
          durationMs: 880,
        })
      }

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
    if (currentMultiplier >= 8) {
      setCutIn({
        id: `flip-cash-cutin-${receipt.nonce}-${Date.now()}`,
        title: `${currentMultiplier.toFixed(2)}× FLIP CASH OUT!`,
        subtitle: `Streak #${streak} · +${formatCredits(payout)}`,
        badge: 'STREAK CHAMPION',
        mascotSrc: VAULT_CUTIN_MASCOT,
        accentHex: '#fbbf24',
        secondaryHex: '#0e7490',
        durationMs: 900,
      })
    }
    if (currentMultiplier >= getBigWinThreshold('flip')) {
      setBigWin({ amount: payout, multiplier: currentMultiplier })
      playSound('bigwin')
      triggerHaptic('bigWin')
    } else {
      playSound('cashout')
      triggerHaptic('cashout')
      if (currentMultiplier >= 3.9) {
        confetti({ particleCount: 85, spread: 70, origin: { y: 0.55 } })
      }
    }
  }, [active, creditReturn, currentMultiplier, spinning, stake, streak])

  const canFlipAgain = active && !spinning && landed
  const canCashOut = active && !spinning && streak > 0
  const headsCount = sessionFlips.filter((item) => item === 'heads').length
  const totalFlips = sessionFlips.length
  const headsPct = totalFlips > 0 ? Math.round((headsCount / totalFlips) * 100) : 50
  const tailsPct = 100 - headsPct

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
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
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
      <div className="mx-auto max-w-3xl space-y-4 overflow-x-clip">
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

        {/* Top Climbing Live Streak Fire Ladder (2× → 4× → 8× → 16× → 32×+) */}
        <div className="rounded-2xl border border-amber-400/30 bg-[linear-gradient(180deg,rgba(26,18,12,0.88)_0%,rgba(12,18,28,0.92)_100%)] p-3.5 shadow-inner">
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-black uppercase tracking-wider text-amber-300">
              <Flame className={`h-3.5 w-3.5 ${streak >= 2 ? 'animate-pulse text-orange-400' : 'text-amber-300'}`} />
              Live Streak Fire Ladder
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
              const isFireTier = step >= 3
              return (
                <motion.div
                  key={step}
                  animate={reached ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                  className={`rounded-xl border px-1.5 py-2 text-center transition ${
                    reached
                      ? isFireTier
                        ? 'border-orange-400 bg-gradient-to-b from-amber-400/30 to-orange-600/22 text-amber-100 shadow-[0_0_16px_rgba(249,115,22,0.42)]'
                        : 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] shadow-[0_0_14px_rgba(0,231,1,0.22)]'
                      : isNext
                        ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                        : 'border-white/10 bg-black/35 text-[var(--text-muted)]'
                  }`}
                >
                  <span className="block text-[9px] font-bold uppercase opacity-75">#{step}</span>
                  <span className="text-xs font-black tabular-nums">{mult.toFixed(1)}×</span>
                </motion.div>
              )
            })}
          </div>
        </div>

        {/* 3D Metallic Spinning Gold / Obsidian Coin Stage */}
        <div className="relative overflow-hidden rounded-2xl border-2 border-amber-400/35 bg-[#071018] shadow-2xl">
          <FlipCoin3DStage
            face={face}
            spinning={spinning}
            roundKey={roundKey}
            durationMs={turboMode ? 380 : 1080}
            onLand={onLand}
          />

          <AnimatePresence>
            {streak > 0 && active && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="pointer-events-none absolute right-4 top-4 z-20 flex items-center gap-1.5 rounded-xl border border-amber-300/70 bg-black/80 px-3 py-1.5 backdrop-blur"
              >
                <Trophy className="h-4 w-4 text-[var(--accent-gold)]" />
                <span className="text-sm font-black text-amber-300 tabular-nums">
                  {formatMultiplier(currentMultiplier)}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Hot / Cold Flip Ratio Bar */}
        <div className="rounded-xl border border-white/12 bg-[var(--bg-panel)]/90 px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold">
            <span className="text-amber-300 tabular-nums">
              Gold Heads {headsPct}% {headsPct > tailsPct && totalFlips >= 2 ? '· HOT' : ''}
            </span>
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              {totalFlips > 0 ? `Hot/Cold Ratio (${totalFlips} Flips)` : 'Hot/Cold Flip Ratio'}
            </span>
            <span className="text-cyan-300 tabular-nums">
              {tailsPct > headsPct && totalFlips >= 2 ? 'HOT · ' : ''}{tailsPct}% Obsidian Tails
            </span>
          </div>
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-black/60 p-[2px]">
            <motion.div
              animate={{ width: `${headsPct}%` }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
              className="h-full rounded-l-full bg-gradient-to-r from-amber-500 via-yellow-300 to-amber-400"
            />
            <motion.div
              animate={{ width: `${tailsPct}%` }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
              className="h-full rounded-r-full bg-gradient-to-r from-cyan-400 via-sky-500 to-slate-700"
            />
          </div>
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

      {/* Sticky Mobile Thumb Action Bar (< md): Heads/Tails Toggle + Flip / Cash Out CTA */}
      <div
        data-mobile-thumb-bar="flip-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active ? (
          <>
            <button
              type="button"
              disabled={!canFlipAgain}
              onClick={() => {
                setChoice('heads')
                triggerFlip('heads')
              }}
              className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/15 px-2.5 py-2 text-xs font-black text-[var(--accent-gold)] active:scale-[0.97] disabled:opacity-40"
            >
              Heads
            </button>
            <button
              type="button"
              disabled={!canFlipAgain}
              onClick={() => {
                setChoice('tails')
                triggerFlip('tails')
              }}
              className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-[#22d3ee]/60 bg-[#22d3ee]/15 px-2.5 py-2 text-xs font-black text-[#67e8f9] active:scale-[0.97] disabled:opacity-40"
            >
              Tails
            </button>
            <button
              type="button"
              disabled={!canCashOut}
              onClick={cashOut}
              className="gampo-cta-primary flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-xl px-3 py-2 text-xs font-black active:scale-[0.98] disabled:opacity-40"
            >
              <Coins className="h-3.5 w-3.5 shrink-0" />
              <span className="tabular-nums">
                {canCashOut ? formatCredits(round2(stake * currentMultiplier)) : 'Collect'}
              </span>
            </button>
          </>
        ) : (
          <>
            <div className="flex shrink-0 items-center gap-1">
              {(['heads', 'tails'] as CoinFace[]).map((side) => (
                <button
                  key={`mobile-flip-${side}`}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setChoice(side)
                    setFace(side)
                  }}
                  className={`min-h-[44px] rounded-xl border px-2.5 py-2 text-xs font-black uppercase transition active:scale-[0.97] disabled:opacity-45 ${
                    choice === side
                      ? side === 'heads'
                        ? 'border-[#ffce00] bg-[#ffce00]/18 text-[#ffce00]'
                        : 'border-[#22d3ee] bg-[#22d3ee]/18 text-[#67e8f9]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {side === 'heads' ? 'H' : 'T'}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={spinning}
              onClick={() => onPlay(readDockStake(dockStake))}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
            >
              <Flame className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Flip {choice.toUpperCase()} · {formatCredits(dockStake)}
              </span>
            </button>
          </>
        )}
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />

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
