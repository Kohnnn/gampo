import { useEffect, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Flame, ShieldAlert, Sparkles, Trophy, Zap } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-moles') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

type BurrowKind = 'hidden' | 'gem' | 'bomb'

interface BurrowCell {
  id: number
  kind: BurrowKind
  revealed: boolean
  hitStep?: number
}

const EMPTY_GRID: BurrowCell[] = Array.from({ length: 9 }, (_, index) => ({
  id: index,
  kind: 'hidden',
  revealed: false,
}))

const STREAK_LADDER = [1.32, 1.64, 1.96, 2.28, 2.6, 2.92]
const CUTIN_MASCOT_SRC = '/assets/games/hosts/host-gameshow-win.webp?v=2120'
const EMERALD_MOLE_GEM = '/assets/games/originals/gem-emerald.webp'
const SUBTERRANEAN_BOMB = '/assets/games/originals/mines-bomb.webp'

/** Zero-SVG 3D Subterranean Neon-Emerald Burrow Pod with Painted Gem/Bomb Pop */
function NeonBurrowPod({
  cell,
  active,
  reducedMotion,
}: {
  cell: BurrowCell
  active: boolean
  reducedMotion: boolean
}) {
  const isGem = cell.revealed && cell.kind === 'gem'
  const isBomb = cell.revealed && cell.kind === 'bomb'

  return (
    <div
      aria-hidden="true"
      className="relative flex h-[86px] w-full flex-col items-center justify-end overflow-hidden pt-2 select-none sm:h-[96px]"
    >
      {/* Smash / Blast impact ring on reveal */}
      {(isGem || isBomb) && !reducedMotion && (
        <motion.span
          initial={{ scale: 0.35, opacity: 0.95 }}
          animate={{ scale: 1.85, opacity: 0 }}
          transition={{ duration: 0.45, ease: 'easeOut' }}
          className={`pointer-events-none absolute top-1/2 h-12 w-12 -translate-y-1/2 rounded-full border-[3px] ${
            isGem
              ? 'border-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.75)]'
              : 'border-rose-500 shadow-[0_0_24px_rgba(244,63,94,0.8)]'
          }`}
        />
      )}

      {/* Hidden burrow badge + glowing peeking radar eyes */}
      {!cell.revealed && (
        <div className="relative z-10 mb-2 flex flex-col items-center gap-2">
          <span
            className={`flex h-8 w-8 items-center justify-center rounded-full border text-xs font-black tabular-nums transition ${
              active
                ? 'border-amber-300/75 bg-amber-400/15 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.28)]'
                : 'border-slate-700 bg-slate-900/80 text-slate-500'
            }`}
          >
            {cell.id + 1}
          </span>
          {active && (
            <div className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-yellow-200 shadow-[0_0_6px_#fde047]" />
              <span className="h-1.5 w-1.5 rounded-full bg-yellow-200 shadow-[0_0_6px_#fde047]" />
            </div>
          )}
        </div>
      )}

      {/* Popping Painted Emerald Gem Mole */}
      {isGem && (
        <motion.div
          initial={reducedMotion ? false : { y: 28, scale: 0.65, opacity: 0 }}
          animate={{ y: 0, scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 430, damping: 18 }}
          className="relative z-20 -mb-2 flex h-16 w-16 items-center justify-center"
        >
          <span className="pointer-events-none absolute inset-1 rounded-full bg-[#00e701]/25 blur-md" />
          <img
            src={EMERALD_MOLE_GEM}
            alt=""
            draggable={false}
            className="relative z-10 h-14 w-14 object-contain drop-shadow-[0_0_16px_rgba(0,231,1,0.8)]"
          />
        </motion.div>
      )}

      {/* Popping Painted Subterranean Bomb */}
      {isBomb && (
        <motion.div
          initial={reducedMotion ? false : { y: 22, scale: 0.6, opacity: 0 }}
          animate={{ y: 0, scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 460, damping: 18 }}
          className="relative z-20 -mb-2 flex h-16 w-16 items-center justify-center"
        >
          <span className="pointer-events-none absolute inset-1 rounded-full bg-rose-500/35 blur-md" />
          <img
            src={SUBTERRANEAN_BOMB}
            alt=""
            draggable={false}
            className="relative z-10 h-14 w-14 object-contain drop-shadow-[0_0_16px_rgba(244,63,94,0.85)]"
          />
        </motion.div>
      )}

      {/* Sculpted Subterranean Burrow Rim & Deep Pit */}
      <div
        className={`relative z-10 flex h-6 w-[86%] items-center justify-center rounded-full border-2 transition ${
          isBomb
            ? 'border-rose-400 bg-gradient-to-b from-rose-900 to-[#190509] shadow-[0_0_16px_rgba(244,63,94,0.45)]'
            : isGem
              ? 'border-[#00e701] bg-gradient-to-b from-emerald-800 to-[#041d11] shadow-[0_0_16px_rgba(0,231,1,0.45)]'
              : active
                ? 'border-amber-400/70 bg-gradient-to-b from-[#163628] to-[#040d0a]'
                : 'border-slate-700/70 bg-gradient-to-b from-[#10211b] to-[#050a08]'
        }`}
      >
        <span
          className={`h-2.5 w-[78%] rounded-full shadow-inner ${
            isBomb ? 'bg-[#36070c]' : isGem ? 'bg-[#032614]' : 'bg-[#02060d]'
          }`}
        />
      </div>
    </div>
  )
}

export function MolesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [cells, setCells] = useState<BurrowCell[]>(EMPTY_GRID)
  const [hits, setHits] = useState(0)
  const [roundStreak, setRoundStreak] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [message, setMessage] = useState('Whack glowing emerald moles and dodge hidden subterranean bombs.')
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const balance = useWalletStore((state) => state.balance)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const oddsMode = oddsModeStore((state) => state.mode)

  const streakLadder = useMemo(
    () => STREAK_LADDER.map((m) => oddsPayoutMultiplier(m, 0.96, oddsMode)),
    [oddsMode],
  )
  const effectiveBombChance = Math.max(0.05, round2(1 - oddsWinChance(1 - 0.24, oddsMode)))
  const safeChancePct = Math.round((1 - effectiveBombChance) * 100)
  const revealedCount = useMemo(() => cells.filter((cell) => cell.revealed).length, [cells])

  const hotStreakTier = useMemo(() => {
    if (hits >= 5) return { label: 'MEGA VAULT STREAK', cls: 'border-amber-300 bg-amber-400/25 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.45)]' }
    if (hits >= 3) return { label: 'ON FIRE COMBO', cls: 'border-emerald-300 bg-emerald-500/25 text-emerald-200 shadow-[0_0_14px_rgba(0,231,1,0.38)]' }
    if (hits >= 2) return { label: 'HOT STREAK', cls: 'border-amber-400/70 bg-amber-500/18 text-amber-300' }
    return null
  }, [hits])

  const finish = (payout: number, won: boolean, text: string) => {
    const mult = round2(payout / Math.max(0.01, stake))
    const result: BetResult = {
      id: `moles-${Date.now()}`,
      game: 'moles',
      stake,
      payout: round2(payout),
      net: round2(payout - stake),
      multiplier: mult,
      won,
      nonce: nextRoll('moles:result').nonce,
      createdAt: Date.now(),
    }
    setResults((previous) => [result, ...previous].slice(0, 10))
    setRoundStreak((prev) => (won ? prev + 1 : 0))
    setActive(false)
    setMessage(text)
    if (won && payout > 0) {
      setWinBurst(`+${formatCredits(round2(payout))}`)
      if (mult >= 10) {
        setCutIn({
          id: `moles-cutin-${Date.now()}`,
          title: `WHACK JACKPOT ${formatMultiplier(mult)}`,
          subtitle: `SUBTERRANEAN STREAK · +${formatCredits(round2(payout))}`,
          badge: 'ARCADE OVERDRIVE',
          mascotSrc: CUTIN_MASCOT_SRC,
          accentHex: '#00e701',
          secondaryHex: '#064e3b',
        })
      }
      if (mult >= getBigWinThreshold('moles')) {
        setBigWin({ amount: round2(payout), multiplier: mult })
        triggerHaptic('bigWin')
      } else {
        triggerHaptic('cashout')
        if (!reducedMotion) {
          confetti({ particleCount: 70, spread: 68, origin: { y: 0.58 } })
        }
      }
    } else {
      setWinBurst(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'moles')) return
    setBigWin(null)
    setCutIn(null)
    setStake(safeStake)
    setCells(EMPTY_GRID.map((cell, index) => ({ ...cell, id: index, kind: 'hidden', revealed: false, hitStep: undefined })))
    setHits(0)
    setMultiplier(1)
    setWinBurst(null)
    setActive(true)
    setMessage('Tap any glowing burrow. Every emerald mole boosts the streak ladder.')
    playSound('chip')
    triggerHaptic('spinKick')
  }

  const reveal = (index: number) => {
    if (!active || cells[index]?.revealed) return
    const bomb = nextFloat(`moles:bomb:${index}:${revealedCount}`) < effectiveBombChance
    const kind: BurrowKind = bomb ? 'bomb' : 'gem'
    const nextHits = bomb ? hits : hits + 1
    const nextCells: BurrowCell[] = cells.map((cell, cellIndex): BurrowCell =>
      cellIndex === index
        ? { ...cell, revealed: true, kind, hitStep: bomb ? undefined : nextHits }
        : cell,
    )
    setCells(nextCells)
    if (bomb) {
      playSound('explode')
      triggerHaptic('mineBoom')
      finish(0, false, 'A bomb detonated and ended the streak. Place a new stake to retry.')
      return
    }
    playSound('minesReveal', { step: nextHits })
    playSound('win', { step: nextHits })
    triggerHaptic('win')
    const nextMultiplier = streakLadder[Math.min(streakLadder.length - 1, nextHits - 1)] ?? round2(1 + nextHits * 0.32)
    setHits(nextHits)
    setMultiplier(nextMultiplier)
    if (nextHits >= 6 || nextCells.every((cell) => cell.revealed)) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'moles', { multiplier: nextMultiplier, reason: 'clear' })
      playSound('bigwin')
      finish(payout, true, `Perfect subterranean clear at ${formatMultiplier(nextMultiplier)}!`)
      return
    }
    setMessage(`Mole #${nextHits} whacked! ${formatCredits(round2(stake * nextMultiplier))} ready to collect.`)
  }

  const cashOut = () => {
    if (!active || hits === 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'moles', { multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Emerald mole streak secured at ${formatMultiplier(multiplier)}.`)
  }

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (active && hits > 0) {
      cashOut()
      return
    }
    if (!active) {
      start(readDockStake(stake))
    }
  }, Boolean(bigWin) || !active || hits > 0)

  const liveReturn = round2(stake * multiplier)

  return (
    <GameWorkspace
      game="moles"
      onPlay={start}
      activeRound={active}
      onCashOut={hits > 0 ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={streakLadder[Math.min(streakLadder.length - 1, hits)]}
      results={results}
      stake={stake}
      onStakeChange={setStake}
      betDockChildren={
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-lg border border-amber-400/25 bg-[var(--bg-canvas)] px-3 py-2 text-xs">
            <span className="text-[var(--text-muted)]">Mole Streak</span>
            <strong className="font-black text-[var(--accent-primary)] tabular-nums">
              {hits}/6 · {formatMultiplier(multiplier)}
            </strong>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-1.5 text-[11px]">
            <span className="text-[var(--text-muted)]">Safe Burrow Odds</span>
            <span className="font-extrabold text-emerald-300 tabular-nums">{safeChancePct}%</span>
          </div>
        </div>
      }
    >
      <div className="mx-auto w-full max-w-3xl space-y-3.5 overflow-x-clip">
        {/* Top Telemetry & Recent Multipliers Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <motion.span
              key={multiplier}
              initial={reducedMotion ? false : { scale: 0.9 }}
              animate={{ scale: 1 }}
              className="inline-flex items-center gap-2 rounded-full border border-[#00e701]/45 bg-[#00e701]/12 px-3.5 py-1 text-xs font-black text-[#00e701] tabular-nums shadow-[0_0_16px_rgba(0,231,1,0.2)]"
            >
              <Trophy className="h-3.5 w-3.5 text-amber-300" />
              {formatMultiplier(multiplier)} · {hits}/6 Moles
            </motion.span>

            {roundStreak > 0 && (
              <motion.span
                key={`moles-round-streak-${roundStreak}`}
                initial={reducedMotion ? false : { scale: 0.85 }}
                animate={{ scale: 1 }}
                className="inline-flex items-center gap-1 rounded-full border border-amber-300/75 bg-amber-400/20 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 tabular-nums shadow-[0_0_12px_rgba(251,191,36,0.3)]"
              >
                <Flame className="h-3 w-3 text-orange-400" />
                {roundStreak} Win Streak
              </motion.span>
            )}

            <AnimatePresence>
              {hotStreakTier && (
                <motion.span
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${hotStreakTier.cls}`}
                >
                  <Flame className="h-3 w-3" />
                  {hotStreakTier.label} ×{hits}
                </motion.span>
              )}
            </AnimatePresence>
          </div>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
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

        {/* Luxury Dark-Emerald / Gold Subterranean Whack-a-Mole Arcade Cabinet */}
        <div className="relative overflow-hidden rounded-3xl border border-amber-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(16,185,129,0.22)_0%,rgba(8,24,19,0.96)_45%,rgba(5,10,16,0.98)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,191,36,0.3)] sm:p-5">
          {/* Arcade Cabinet Marquee Header */}
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300/35 bg-gradient-to-r from-[#091c16] via-[#132f22] to-[#091c16] px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(254,240,138,0.25)]">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-2.5 w-2.5 rounded-full bg-[#00e701] shadow-[0_0_10px_#00e701]" />
              <span className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-200">
                Subterranean Arcade Cabinet
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-extrabold tabular-nums">
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-0.5 text-emerald-300">
                <Zap className="h-3 w-3" /> Safe {safeChancePct}%
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/12 px-2.5 py-0.5 text-rose-300">
                <ShieldAlert className="h-3 w-3" /> Bomb {100 - safeChancePct}%
              </span>
            </div>
          </div>

          {/* Live Step Multiplier Ladder Pill Bar */}
          <div className="no-scrollbar mb-4 flex items-center gap-1.5 overflow-x-auto pb-1">
            {streakLadder.map((mult, idx) => {
              const reached = idx < hits
              const next = active && idx === hits
              return (
                <motion.div
                  key={idx}
                  animate={reached && !reducedMotion ? { scale: [1, 1.07, 1] } : { scale: 1 }}
                  className={`flex min-w-[66px] flex-1 flex-col items-center rounded-xl border px-2 py-1.5 text-center transition ${
                    reached
                      ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701] shadow-[0_0_14px_rgba(0,231,1,0.3)]'
                      : next
                        ? 'border-amber-300 bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/60 shadow-[0_0_16px_rgba(251,191,36,0.35)]'
                        : 'border-white/10 bg-black/35 text-slate-400'
                  }`}
                >
                  <span className="text-[9px] font-black uppercase tracking-wider opacity-80">
                    {next ? 'NEXT' : `STEP ${idx + 1}`}
                  </span>
                  <span className="text-xs font-black tabular-nums">{mult.toFixed(2)}×</span>
                </motion.div>
              )
            })}
          </div>

          {/* 3x3 Sculpted Burrow Grid */}
          <div className="mx-auto grid max-w-lg grid-cols-3 gap-2.5 sm:gap-3.5">
            {cells.map((cell) => {
              const canPick = active && !cell.revealed
              const isGem = cell.revealed && cell.kind === 'gem'
              const isBomb = cell.revealed && cell.kind === 'bomb'
              return (
                <motion.button
                  key={cell.id}
                  type="button"
                  disabled={!canPick}
                  whileHover={canPick && !reducedMotion ? { y: -3, scale: 1.02 } : undefined}
                  whileTap={canPick ? { scale: 0.94 } : undefined}
                  onClick={() => reveal(cell.id)}
                  aria-label={
                    isGem
                      ? `Burrow ${cell.id + 1}: Emerald Mole hit`
                      : isBomb
                        ? `Burrow ${cell.id + 1}: Bomb detonated`
                        : `Whack burrow ${cell.id + 1}`
                  }
                  className={`group relative flex flex-col items-center justify-center rounded-2xl border p-2 transition ${
                    isBomb
                      ? 'border-rose-400/80 bg-gradient-to-b from-rose-950/80 to-[#14070a] shadow-[0_0_24px_rgba(239,68,68,0.4)]'
                      : isGem
                        ? 'border-[#00e701]/80 bg-gradient-to-b from-emerald-950/80 to-[#061810] shadow-[0_0_24px_rgba(0,231,1,0.34)]'
                        : canPick
                          ? 'cursor-pointer border-amber-400/35 bg-gradient-to-b from-[#12261e] to-[#07110d] hover:border-amber-300/80 hover:shadow-[0_0_22px_rgba(251,191,36,0.28)]'
                          : 'border-white/10 bg-[#081210]/80 opacity-75'
                  }`}
                >
                  <NeonBurrowPod cell={cell} active={active} reducedMotion={reducedMotion} />

                  {/* Step Pill Overlay on revealed tiles */}
                  {isGem && cell.hitStep && (
                    <span className="mt-0.5 rounded-full border border-[#00e701]/60 bg-[#00e701]/20 px-2 py-0.5 text-[10px] font-black text-[#00e701] tabular-nums">
                      {streakLadder[Math.min(streakLadder.length - 1, cell.hitStep - 1)].toFixed(2)}×
                    </span>
                  )}
                  {isBomb && (
                    <span className="mt-0.5 rounded-full border border-rose-400/60 bg-rose-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-rose-200">
                      BOOM
                    </span>
                  )}
                  {!cell.revealed && (
                    <span className="mt-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-200/70">
                      {active ? 'WHACK' : 'READY'}
                    </span>
                  )}
                </motion.button>
              )
            })}
          </div>

          {/* Live Cabinet Cashout Action Bar */}
          {active && hits > 0 && (
            <motion.div
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-4 flex justify-center"
            >
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={cashOut}
                className="inline-flex w-full max-w-md items-center justify-between gap-3 rounded-xl border border-amber-300/80 bg-gradient-to-r from-[#00e701] via-[#22c55e] to-[#facc15] px-5 py-3 text-sm font-black text-[#041407] shadow-[0_0_28px_rgba(0,231,1,0.4)] transition hover:brightness-110"
              >
                <span className="uppercase tracking-wider">Collect Streak · {formatMultiplier(multiplier)}</span>
                <span className="rounded-lg bg-black/20 px-2.5 py-0.5 tabular-nums">
                  {formatCredits(liveReturn)}
                </span>
              </motion.button>
            </motion.div>
          )}
        </div>

        {/* Win Burst Banner */}
        <div className="flex h-9 items-center justify-center overflow-hidden">
          <AnimatePresence>
            {winBurst && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[#00e701]/55 bg-[#00e701]/15 px-4 py-1.5 text-xs font-black text-[#00e701]"
              >
                <Sparkles className="h-4 w-4 text-amber-300" /> Mole Vault Collected · {winBurst}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <p className="text-center text-xs font-semibold text-[var(--text-secondary)]" aria-live="polite">
          {message}
        </p>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Start Whacking / Collect Streak CTA */}
      <div
        data-mobile-thumb-bar="moles-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active && hits > 0 ? (
          <button
            type="button"
            onClick={cashOut}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-[#00e701] via-[#22c55e] to-[#facc15] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#041407] shadow-[0_0_24px_rgba(0,231,1,0.4)] active:scale-[0.98]"
          >
            <span className="inline-flex items-center gap-1.5">
              <Trophy className="h-4 w-4 shrink-0" />
              Collect · {formatMultiplier(multiplier)}
            </span>
            <span className="rounded-lg bg-black/20 px-2 py-0.5 tabular-nums">
              {formatCredits(liveReturn)}
            </span>
          </button>
        ) : active ? (
          <div className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-amber-400/40 bg-amber-400/12 px-3.5 py-2 text-xs font-extrabold text-amber-200">
            <span>Tap a glowing burrow</span>
            <span className="tabular-nums text-[var(--accent-primary)]">
              Next {formatMultiplier(streakLadder[0])}
            </span>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setStake((prev) => Math.max(1, round2(prev / 2)))
              }}
              className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-black text-[var(--text-secondary)] active:scale-[0.97]"
            >
              ½
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setStake((prev) => round2(prev * 2))
              }}
              className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-black text-[var(--text-secondary)] active:scale-[0.97]"
            >
              2×
            </button>
            <button
              type="button"
              onClick={() => start(readDockStake(stake))}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Zap className="h-4 w-4 shrink-0" />
              <span className="truncate">Start Whacking · {formatCredits(stake)}</span>
            </button>
          </>
        )}
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="moles"
        gameTitle="Moles"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
