import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flame, Sparkles } from 'lucide-react'
import type { CoinFace } from '../../engines/showcase'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

const VAULT_CUTIN_MASCOT = '/assets/games/hosts/host-vault-win.webp?v=2120'
const STREAK_RUNGS = [
  { rung: 1, tierLabel: '2×' },
  { rung: 2, tierLabel: '4×' },
  { rung: 3, tierLabel: '8×' },
  { rung: 4, tierLabel: '16×' },
  { rung: 5, tierLabel: '32×+' },
  { rung: 6, tierLabel: '64×+' },
] as const

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

/** 3D Metallic Gold (Heads) & Obsidian (Tails) Coin Physics Stage (preserve-3d + specular sheen) */
function MetallicCoin3DStage({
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
    <div className="relative flex h-[252px] w-full flex-col items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_50%_38%,rgba(251,191,36,0.16)_0%,rgba(12,20,34,0.94)_54%,#050912_100%)] px-4 py-5 [perspective:1200px]">
      {/* Ambient Spotlight Aura */}
      <motion.div
        aria-hidden="true"
        animate={
          spinning
            ? { scale: [0.95, 1.22, 0.95], opacity: [0.45, 0.9, 0.45] }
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

      {/* Dual Concentric Landing Impact Flash Rings */}
      <AnimatePresence>
        {!spinning && roundKey > 0 && (
          <>
            <motion.div
              key={`impact-${roundKey}`}
              aria-hidden="true"
              initial={{ scale: 0.55, opacity: 0.95 }}
              animate={{ scale: 1.75, opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.58, ease: 'easeOut' }}
              className="pointer-events-none absolute h-40 w-40 rounded-full border-[3px]"
              style={{
                borderColor: isHeads ? '#fbbf24' : '#22d3ee',
                boxShadow: isHeads ? '0 0 32px rgba(251,191,36,0.75)' : '0 0 32px rgba(34,211,238,0.75)',
              }}
            />
            <motion.div
              key={`impact-inner-${roundKey}`}
              aria-hidden="true"
              initial={{ scale: 0.72, opacity: 0.85 }}
              animate={{ scale: 1.38, opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.42, ease: 'easeOut' }}
              className="pointer-events-none absolute h-36 w-36 rounded-full border-2 border-yellow-100/80"
            />
          </>
        )}
      </AnimatePresence>

      {/* 3D Toss & Flip Physics Wrapper */}
      <motion.div
        key={`toss-${roundKey}`}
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
          key={`spin-${roundKey}`}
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
          {/* Metallic Coin Edge Depth Layers */}
          <div
            aria-hidden="true"
            style={{ transform: 'translateZ(-3px)' }}
            className="absolute inset-0 rounded-full border-[5px] border-amber-600/80 bg-gradient-to-b from-amber-300 via-amber-700 to-slate-900"
          />

          {/* FRONT FACE: 24K METALLIC GOLD (HEADS) */}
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
            {/* Diagonal Specular Sheen */}
            <motion.span
              aria-hidden="true"
              animate={{ x: ['-140%', '160%'] }}
              transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 1.4, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-y-0 w-14 -skew-x-24 bg-gradient-to-r from-transparent via-white/65 to-transparent"
            />
          </div>

          {/* BACK FACE: OBSIDIAN & CYAN TITANIUM (TAILS) */}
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
            {/* Diagonal Specular Sheen */}
            <motion.span
              aria-hidden="true"
              animate={{ x: ['-140%', '160%'] }}
              transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 1.4, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-y-0 w-14 -skew-x-24 bg-gradient-to-r from-transparent via-cyan-200/45 to-transparent"
            />
          </div>
        </motion.div>
      </motion.div>

      {/* Dynamic Floor Shadow */}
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

      {/* Active Coin Label Pill */}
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

export function CoinFlipGame() {
  const [choice, setChoice] = useState<CoinFace>('heads')
  const [face, setFace] = useState<CoinFace>('heads')
  const [spinning, setSpinning] = useState(false)
  const [roundKey, setRoundKey] = useState(0)
  const [active, setActive] = useState(false)
  const [landed, setLanded] = useState(false)
  const [streak, setStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [stake, setStake] = useState(0)
  const [dockStake, setDockStake] = useState(10)
  const [flipHistory, setFlipHistory] = useState<CoinFace[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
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
    triggerHaptic('spinKick')
  }, [choice, effectiveWinChance])

  const startRound = useCallback(
    (amount: number, isAuto: boolean) => {
      if (active || !placeStake(amount, 'coinflip')) return false
      setBigWin(null)
      lastStakeRef.current = amount
      setDockStake(amount)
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
      setFlipHistory((prev) => [landedFace, ...prev].slice(0, 24))
      if (landedFace !== choice) {
        setActive(false)
        setStreak(0)
        setMultiplier(1)
        playSound('lose')
        triggerHaptic('reelStop')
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
      setBestStreak((prev) => Math.max(prev, nextStreak))
      setMultiplier(nextMultiplier)
      playSound('win')
      triggerHaptic(nextStreak >= 3 ? 'cascade' : 'win')

      if (nextMultiplier >= 8) {
        setCutIn({
          id: `coinflip-streak-${Date.now()}-${nextStreak}`,
          title: `${nextMultiplier.toFixed(2)}× FIRE STREAK!`,
          subtitle: `${nextStreak} Consecutive Hits · ${formatCredits(round2(stake * nextMultiplier))}`,
          badge: 'GOLD OVERDRIVE',
          mascotSrc: VAULT_CUTIN_MASCOT,
          accentHex: '#fbbf24',
          secondaryHex: '#0e7490',
          durationMs: 880,
        })
      }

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
    if (multiplier >= 8) {
      setCutIn({
        id: `coinflip-cash-cutin-${receipt.nonce}-${Date.now()}`,
        title: `${multiplier.toFixed(2)}× VAULT COLLECT!`,
        subtitle: `${streak} Streak · +${formatCredits(payout)}`,
        badge: 'COIN CHAMPION',
        mascotSrc: VAULT_CUTIN_MASCOT,
        accentHex: '#fbbf24',
        secondaryHex: '#0e7490',
        durationMs: 900,
      })
    }
    if (multiplier >= getBigWinThreshold('coinflip')) {
      setBigWin({ amount: payout, multiplier })
      playSound('bigwin')
      triggerHaptic('bigWin')
    } else {
      playSound('cashout')
      triggerHaptic('cashout')
    }
  }, [active, choice, creditReturn, landed, multiplier, stake, streak])

  const canCashOut = active && !spinning && landed && multiplier > 1
  const headsCount = flipHistory.filter((item) => item === 'heads').length
  const totalFlips = flipHistory.length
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
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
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
      <div className="mx-auto max-w-3xl space-y-4 overflow-x-clip">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/45 bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-black text-[var(--accent-gold)] tabular-nums">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              {active ? `${multiplier.toFixed(2)}× · ${streak} Streak` : `Side: ${choice.toUpperCase()} · ${stepMultiplier.toFixed(2)}×`}
            </span>
            <motion.span
              key={`coin-streak-${streak}`}
              initial={{ scale: 0.88 }}
              animate={{ scale: 1 }}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-black tabular-nums ${
                streak > 0
                  ? 'border-orange-400/75 bg-orange-500/20 text-amber-200 shadow-[0_0_14px_rgba(249,115,22,0.35)]'
                  : 'border-white/12 bg-black/35 text-slate-400'
              }`}
            >
              <Flame className={`h-3 w-3 ${streak > 0 ? 'text-orange-400' : 'text-slate-500'}`} />
              Streak: {streak}
              {bestStreak > 1 && <span className="text-[10px] opacity-75">· Best {bestStreak}</span>}
            </motion.span>
          </div>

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

        {/* Live Streak Fire Ladder (2× → 4× → 8× → 16× → 32×+) */}
        <div className="rounded-2xl border border-amber-400/30 bg-[linear-gradient(180deg,rgba(26,18,12,0.88)_0%,rgba(12,18,28,0.92)_100%)] p-3 shadow-inner">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-black uppercase tracking-wider text-amber-300">
              <Flame className={`h-3.5 w-3.5 ${streak >= 2 ? 'animate-pulse text-orange-400' : 'text-amber-300'}`} />
              Live Streak Fire Ladder
            </span>
            <span className="font-bold text-slate-300 tabular-nums">
              {stepMultiplier.toFixed(2)}× per consecutive hit
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
            {STREAK_RUNGS.map(({ rung, tierLabel }) => {
              const rungMult = Number(Math.pow(stepMultiplier, rung).toFixed(2))
              const hit = streak >= rung
              const nextUp = active && streak + 1 === rung
              return (
                <motion.div
                  key={rung}
                  animate={hit ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                  className={`rounded-xl border px-2 py-1.5 text-center transition ${
                    hit
                      ? 'border-orange-400 bg-gradient-to-b from-amber-400/28 to-orange-600/20 text-amber-100 shadow-[0_0_18px_rgba(249,115,22,0.38)]'
                      : nextUp
                        ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00]'
                        : 'border-white/10 bg-black/35 text-[var(--text-muted)]'
                  }`}
                >
                  <span className="block text-[9px] font-black uppercase tracking-wider opacity-80">
                    Tier {tierLabel}
                  </span>
                  <span className="text-xs font-black tabular-nums">{rungMult.toFixed(2)}×</span>
                </motion.div>
              )
            })}
          </div>
        </div>

        {/* 3D Metallic Gold/Obsidian Coin Stage */}
        <div className="overflow-hidden rounded-2xl border-2 border-amber-400/35 bg-[#071018] shadow-[0_20px_50px_rgba(0,0,0,0.55)]">
          <MetallicCoin3DStage
            face={face}
            spinning={spinning}
            roundKey={roundKey}
            durationMs={turboMode ? 360 : 1080}
            onLand={onLand}
          />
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

      {/* Sticky Mobile Thumb Action Bar (< md): Side Toggle + Flip / Collect CTA */}
      <div
        data-mobile-thumb-bar="coinflip-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active ? (
          <>
            <button
              type="button"
              disabled={spinning || !landed}
              onClick={flip}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="truncate">{spinning ? 'Flipping…' : `Flip Again (${round2(multiplier * stepMultiplier).toFixed(2)}×)`}</span>
            </button>
            <button
              type="button"
              disabled={!canCashOut}
              onClick={cashOut}
              className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-amber-300/80 bg-amber-400/20 px-3 py-2 text-xs font-black text-amber-200 active:scale-[0.97] disabled:opacity-40"
            >
              <span className="tabular-nums">Collect {multiplier.toFixed(2)}×</span>
            </button>
          </>
        ) : (
          <>
            <div className="flex shrink-0 items-center gap-1">
              {(['heads', 'tails'] as CoinFace[]).map((item) => (
                <button
                  key={`mobile-side-${item}`}
                  type="button"
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setChoice(item)
                    setFace(item)
                  }}
                  className={`min-h-[44px] rounded-xl border px-2.5 py-2 text-xs font-black uppercase transition active:scale-[0.97] ${
                    choice === item
                      ? item === 'heads'
                        ? 'border-[#ffce00] bg-[#ffce00]/18 text-[#ffce00]'
                        : 'border-[#22d3ee] bg-[#22d3ee]/18 text-[#67e8f9]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {item === 'heads' ? 'H' : 'T'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onPlay(readDockStake('coinflip', dockStake))}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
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
        gameSlug="coinflip"
        gameTitle="Coinflip"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
