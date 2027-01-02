import { useEffect, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Crown, Dices, Flame, ShieldAlert, ShieldCheck, Skull, Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextInt, nextRoll, shuffle } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-snakes') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

const MULTIPLIERS = [1, 1.12, 1.28, 1.5, 1.8, 2.2, 2.8, 3.6, 4.8, 6.4]
const CUTIN_MASCOT_SRC = '/assets/games/hosts/host-gameshow-win.webp?v=2120'

// 3x3 LED pip layouts (0..8) for crisp zero-SVG tactile 2d6 temple dice
const DIE_PIP_SLOTS: Record<number, readonly number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
}

const TOP_ROW_INDICES = [0, 1, 2, 3, 4] as const
const BOTTOM_ROW_INDICES = [9, 8, 7, 6, 5] as const

function NeonTempleDie({ value, label }: { value: number | null; label: string }) {
  const activePips = value ? new Set(DIE_PIP_SLOTS[value] ?? []) : new Set<number>()
  return (
    <div
      role="img"
      aria-label={value ? `${label}: ${value}` : `${label}: ready`}
      className={`relative grid h-11 w-11 grid-cols-3 grid-rows-3 place-items-center rounded-xl border-2 p-1.5 select-none shadow-[0_8px_18px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.22)] ${
        value === 6
          ? 'border-[#00e701] bg-gradient-to-br from-[#103526] to-[#06130e] shadow-[0_0_18px_rgba(0,231,1,0.45)]'
          : value
            ? 'border-amber-300 bg-gradient-to-br from-[#1e293b] to-[#090f1a] shadow-[0_0_14px_rgba(251,191,36,0.3)]'
            : 'border-slate-700 bg-[#0b1320]'
      }`}
    >
      {value ? (
        Array.from({ length: 9 }, (_, slot) => (
          <span
            key={slot}
            className={`h-2 w-2 rounded-full transition ${
              activePips.has(slot)
                ? value === 6
                  ? 'bg-[#00e701] shadow-[0_0_8px_#00e701]'
                  : 'bg-yellow-200 shadow-[0_0_7px_#fbbf24]'
                : 'opacity-0'
            }`}
          />
        ))
      ) : (
        <span className="col-span-3 row-span-3 text-base font-black text-slate-500">?</span>
      )}
    </div>
  )
}

export function SnakesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [position, setPosition] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [viperTiles, setViperTiles] = useState<Set<number>>(new Set())
  const [dice, setDice] = useState<[number, number] | null>(null)
  const [rollKey, setRollKey] = useState(0)
  const [rollsTaken, setRollsTaken] = useState(0)
  const [comboStreak, setComboStreak] = useState(0)
  const [bustedAt, setBustedAt] = useState<number | null>(null)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [message, setMessage] = useState('Place a stake to enter the emerald temple path.')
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

  const effectiveMultipliers = useMemo(
    () => MULTIPLIERS.map((value, idx) => (idx === 0 ? 1 : oddsPayoutMultiplier(value, 0.965, oddsMode))),
    [oddsMode],
  )

  const remainingSerpents = useMemo(() => {
    let count = 0
    for (const tile of viperTiles) {
      if (tile > position) count += 1
    }
    return count
  }, [position, viperTiles])

  const remainingTilesAhead = Math.max(0, MULTIPLIERS.length - 1 - position)
  const aheadRiskPct = remainingTilesAhead > 0
    ? Math.round((remainingSerpents / remainingTilesAhead) * 100)
    : 0

  const finish = (payout: number, won: boolean, text: string) => {
    const mult = round2(payout / Math.max(0.01, stake))
    const result: BetResult = {
      id: `snakes-${Date.now()}`,
      game: 'snakes',
      stake,
      payout: round2(payout),
      net: round2(payout - stake),
      multiplier: mult,
      won,
      nonce: nextRoll('snakes:result').nonce,
      roll: nextFloat('snakes:result-roll'),
      createdAt: Date.now(),
    }
    setResults((previous) => [result, ...previous].slice(0, 10))
    setComboStreak((prev) => (won ? prev + 1 : 0))
    setActive(false)
    setMessage(text)
    if (won && payout > 0) {
      setWinBurst(`+${formatCredits(round2(payout))}`)
      if (mult >= 10) {
        setCutIn({
          id: `snakes-cutin-${Date.now()}`,
          title: `TEMPLE CROWN ${formatMultiplier(mult)}`,
          subtitle: `GOLDEN SERPENT ESCAPE · +${formatCredits(round2(payout))}`,
          badge: 'TEMPLE JACKPOT',
          mascotSrc: CUTIN_MASCOT_SRC,
          accentHex: '#fbbf24',
          secondaryHex: '#064e3b',
        })
      }
      if (mult >= getBigWinThreshold('snakes')) {
        setBigWin({ amount: round2(payout), multiplier: mult })
        triggerHaptic('bigWin')
      } else {
        triggerHaptic('cashout')
        if (!reducedMotion) {
          confetti({ particleCount: 75, spread: 70, origin: { y: 0.58 } })
        }
      }
    } else {
      setWinBurst(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'snakes')) return
    setBigWin(null)
    setCutIn(null)
    setStake(safeStake)
    setPosition(0)
    setBustedAt(null)
    setRollsTaken(0)
    setMultiplier(1)
    setWinBurst(null)
    const viperCount = oddsMode === 'lucky' ? 2 : 3
    setViperTiles(
      new Set(
        shuffle(
          'snakes:vipers',
          Array.from({ length: MULTIPLIERS.length - 2 }, (_, index) => index + 1),
        ).slice(0, viperCount),
      ),
    )
    setDice(null)
    setActive(true)
    setMessage('Roll 2d6 to advance across the temple treasure tiles and dodge crimson serpents.')
    playSound('chip')
    triggerHaptic('spinKick')
  }

  const rollDice = () => {
    if (!active) return
    const first = nextInt('snakes:dice-a', 6) + 1
    const second = nextInt('snakes:dice-b', 6) + 1
    setDice([first, second])
    setRollKey((k) => k + 1)
    setRollsTaken((r) => r + 1)
    playSound('diceRoll')
    playSound('diceLand')
    const stepDelta = Math.max(1, Math.ceil((first + second) / 3))
    const nextPosition = Math.min(MULTIPLIERS.length - 1, position + stepDelta)
    const viper = viperTiles.has(nextPosition) && nextPosition < MULTIPLIERS.length - 1
    if (viper) {
      playSound('explode')
      triggerHaptic('mineBoom')
      setPosition(nextPosition)
      setBustedAt(nextPosition)
      finish(0, false, `Serpent strike on Tile ${nextPosition}! Start another temple run when ready.`)
      return
    }
    const nextMultiplier = effectiveMultipliers[nextPosition]
    setPosition(nextPosition)
    setMultiplier(nextMultiplier)
    if (nextPosition === MULTIPLIERS.length - 1) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'snakes', { multiplier: nextMultiplier, reason: 'nest' })
      playSound('bigwin')
      finish(payout, true, `Golden Nest reached! ${formatCredits(payout)} returned.`)
      return
    }
    playSound('win', { step: nextPosition })
    triggerHaptic('win')
    setMessage(`Advanced +${stepDelta} to Tile ${nextPosition}! Current return ${formatCredits(round2(stake * nextMultiplier))}.`)
  }

  const cashOut = () => {
    if (!active || position === 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'snakes', { multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Temple treasure secured at ${formatMultiplier(multiplier)}.`)
  }

  useGameSpacebar(
    () => {
      if (bigWin) {
        setBigWin(null)
        return
      }
      if (active) {
        rollDice()
        return
      }
      start(readDockStake(stake))
    },
    true,
    {
      onShiftTrigger: () => {
        if (active && position > 0) cashOut()
      },
    },
  )

  const diceStepPreview = dice ? Math.max(1, Math.ceil((dice[0] + dice[1]) / 3)) : null
  const liveReturn = round2(stake * multiplier)

  const renderTileCard = (idx: number) => {
    const mult = effectiveMultipliers[idx]
    const isViper = viperTiles.has(idx)
    const isCurrent = position === idx
    const isPassed = idx < position && bustedAt === null
    const isNest = idx === MULTIPLIERS.length - 1
    const isStart = idx === 0
    const isHitSerpent = bustedAt === idx

    return (
      <motion.div
        key={idx}
        animate={
          isCurrent && !reducedMotion
            ? { scale: [1, 1.05, 1] }
            : isHitSerpent && !reducedMotion
              ? { x: [-3, 3, -2, 0] }
              : { scale: 1 }
        }
        transition={{ duration: 0.3 }}
        className={`relative flex min-h-[78px] flex-col items-center justify-between rounded-2xl border-2 px-1.5 py-2 text-center transition-all sm:min-h-[86px] ${
          isHitSerpent
            ? 'border-rose-400 bg-gradient-to-b from-rose-950/90 to-[#23070e] shadow-[0_0_24px_rgba(244,63,94,0.6)]'
            : isCurrent
              ? 'border-yellow-200 bg-gradient-to-b from-[#173619] to-[#081a0f] ring-2 ring-[#00e701]/65 shadow-[0_0_26px_rgba(0,231,1,0.48)]'
              : isViper
                ? 'border-rose-500/65 bg-gradient-to-b from-[#2b0b15] to-[#13060c]'
                : isNest
                  ? 'border-amber-300 bg-gradient-to-b from-[#332307] to-[#171005] shadow-[0_0_20px_rgba(251,191,36,0.3)]'
                  : isPassed
                    ? 'border-[#00e701]/70 bg-gradient-to-b from-[#082d1c] to-[#051810]'
                    : 'border-emerald-400/20 bg-gradient-to-b from-[#0c1d21] to-[#061015]'
        }`}
      >
        {/* Roll impact shockwave ring on current tile */}
        {isCurrent && rollKey > 0 && !reducedMotion && (
          <motion.span
            key={`tile-impact-${rollKey}-${idx}`}
            aria-hidden="true"
            initial={{ scale: 0.72, opacity: 0.9 }}
            animate={{ scale: 1.24, opacity: 0 }}
            transition={{ duration: 0.48, ease: 'easeOut' }}
            className={`pointer-events-none absolute -inset-1 rounded-2xl border-2 ${
              isHitSerpent ? 'border-rose-400' : 'border-[#00e701]'
            }`}
          />
        )}

        {/* Active player crown token floating at top-right */}
        {isCurrent && (
          <motion.span
            layoutId="snakes-player-token"
            className={`absolute -top-2.5 right-1.5 z-20 flex h-6 w-6 items-center justify-center rounded-full border-2 shadow-lg ${
              isHitSerpent
                ? 'border-rose-200 bg-rose-500 text-white'
                : 'border-yellow-100 bg-gradient-to-br from-yellow-200 via-amber-400 to-amber-600 text-[#1b0e02] shadow-[0_0_16px_rgba(251,191,36,0.85)]'
            }`}
          >
            <Crown className="h-3.5 w-3.5" />
          </motion.span>
        )}

        <span
          className={`text-[8px] font-black uppercase tracking-wider sm:text-[9px] ${
            isViper ? 'text-rose-300' : isNest ? 'text-amber-300' : isPassed ? 'text-emerald-300' : 'text-slate-400'
          }`}
        >
          {isStart ? 'GATE' : isNest ? 'CROWN NEST' : isViper ? 'VIPER' : `TILE ${idx}`}
        </span>

        {isViper ? (
          <div className="flex items-center justify-center text-rose-400">
            <Skull className="h-5 w-5 drop-shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
          </div>
        ) : (
          <strong
            className={`text-sm font-black tabular-nums sm:text-base ${
              isCurrent
                ? 'text-yellow-200'
                : isNest
                  ? 'text-amber-300'
                  : isPassed
                    ? 'text-[#00e701]'
                    : 'text-white'
            }`}
          >
            {mult.toFixed(2)}×
          </strong>
        )}

        <span
          className={`h-1.5 w-5 rounded-full ${
            isViper
              ? 'bg-rose-500 shadow-[0_0_8px_#f43f5e]'
              : isPassed || isCurrent
                ? 'bg-[#00e701] shadow-[0_0_8px_#00e701]'
                : 'bg-slate-700'
          }`}
        />
      </motion.div>
    )
  }

  return (
    <GameWorkspace
      game="snakes"
      onPlay={start}
      activeRound={active}
      onCashOut={position > 0 ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={effectiveMultipliers[Math.min(effectiveMultipliers.length - 1, position + 1)]}
      results={results}
      stake={stake}
      onStakeChange={setStake}
      betDockChildren={
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-lg border border-amber-400/25 bg-[var(--bg-canvas)] px-3 py-2 text-xs">
            <span className="text-[var(--text-muted)]">Temple Tile</span>
            <strong className="font-black text-[var(--accent-primary)] tabular-nums">
              {position}/{MULTIPLIERS.length - 1} · {formatMultiplier(multiplier)}
            </strong>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-1.5 text-[11px]">
            <span className="text-[var(--text-muted)]">Serpents Ahead</span>
            <span className="font-extrabold text-rose-300 tabular-nums">{remainingSerpents}</span>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto w-full max-w-4xl space-y-3.5 overflow-x-clip">
        {/* Top Multiplier & Recent Results Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <motion.span
              key={multiplier}
              initial={reducedMotion ? false : { scale: 0.9 }}
              animate={{ scale: 1 }}
              className="inline-flex items-center gap-2 rounded-full border border-amber-400/45 bg-amber-400/12 px-3.5 py-1 text-xs font-black text-amber-200 tabular-nums shadow-[0_0_16px_rgba(251,191,36,0.2)]"
            >
              <Crown className="h-3.5 w-3.5 text-amber-300" />
              {formatMultiplier(multiplier)} · Tile {position}/9
            </motion.span>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-extrabold text-emerald-300 tabular-nums">
              <ShieldCheck className="h-3.5 w-3.5" /> Rolls {rollsTaken}
            </span>
            {comboStreak > 0 && (
              <motion.span
                key={`snakes-combo-${comboStreak}`}
                initial={reducedMotion ? false : { scale: 0.85 }}
                animate={{ scale: 1 }}
                className="inline-flex items-center gap-1 rounded-full border border-amber-300/75 bg-amber-400/20 px-2.5 py-1 text-[11px] font-black text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.32)] tabular-nums"
              >
                <Flame className="h-3.5 w-3.5 text-orange-400" />
                {comboStreak}× Combo
              </motion.span>
            )}
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-extrabold text-rose-300 tabular-nums">
              <ShieldAlert className="h-3.5 w-3.5" /> Risk {aheadRiskPct}%
            </span>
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

        {/* Glowing Emerald-Gold Temple Dice Board */}
        <div className="relative overflow-hidden rounded-3xl border border-amber-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(16,185,129,0.2)_0%,rgba(7,22,19,0.96)_48%,rgba(5,9,15,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,191,36,0.28)] sm:p-5">
          {/* Temple Header Telemetry */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/25 bg-[#061813]/85 px-3.5 py-2">
            <span className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-200">
              Emerald-Gold Temple Track
            </span>
            <span className="text-[11px] font-bold text-emerald-300 tabular-nums">
              {active
                ? `Live Return: ${formatCredits(liveReturn)}`
                : `Max Nest: ${effectiveMultipliers[effectiveMultipliers.length - 1].toFixed(2)}×`}
            </span>
          </div>

          {/* Vibrant Neon-Emerald Serpentine 10-Tile Arcade Board (Zero-SVG) */}
          <div
            role="region"
            aria-label={`Neon-Emerald Temple snake board, token on tile ${position}`}
            className="relative rounded-2xl border border-[#00e701]/25 bg-[radial-gradient(ellipse_at_50%_50%,rgba(0,231,1,0.1)_0%,rgba(5,13,18,0.94)_72%)] p-3 sm:p-4"
          >
            {/* Top Row: Tiles 0 → 4 (Left to Right) */}
            <div className="relative grid grid-cols-5 gap-2 sm:gap-3">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-6 top-1/2 h-1 -translate-y-1/2 rounded-full bg-gradient-to-r from-[#00e701]/45 via-amber-400/40 to-[#00e701]/45"
              />
              {TOP_ROW_INDICES.map((idx) => renderTileCard(idx))}
            </div>

            {/* Right-side serpentine turn conduit (Tile 4 → Tile 5) */}
            <div className="my-2 flex items-center justify-between px-2 text-[9px] font-black uppercase tracking-[0.2em]">
              <span className="text-amber-300/75">← CROWN FINISH (9)</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#00e701]/40 bg-[#00e701]/12 px-2.5 py-0.5 text-[#00e701]">
                SERPENTINE TURN ↓
              </span>
            </div>

            {/* Bottom Row: Tiles 9 ← 5 (Right to Left) */}
            <div className="relative grid grid-cols-5 gap-2 sm:gap-3">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-6 top-1/2 h-1 -translate-y-1/2 rounded-full bg-gradient-to-r from-amber-300/55 via-[#00e701]/45 to-amber-400/40"
              />
              {BOTTOM_ROW_INDICES.map((idx) => renderTileCard(idx))}
            </div>
          </div>

          {/* Rolling 2d6 Visual Dice Dock + Direct Actions */}
          <div className="mt-4 flex flex-col items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-[#07151a]/90 p-3.5 sm:flex-row">
            <div className="flex items-center gap-3">
              <motion.div
                key={`die-a-${rollKey}`}
                initial={rollKey > 0 && !reducedMotion ? { rotate: -22, scale: 0.78 } : false}
                animate={{ rotate: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                className="shrink-0"
              >
                <NeonTempleDie value={dice ? dice[0] : null} label="Die A" />
              </motion.div>
              <motion.div
                key={`die-b-${rollKey}`}
                initial={rollKey > 0 && !reducedMotion ? { rotate: 22, scale: 0.78 } : false}
                animate={{ rotate: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18, delay: 0.04 }}
                className="shrink-0"
              >
                <NeonTempleDie value={dice ? dice[1] : null} label="Die B" />
              </motion.div>

              <div className="text-left">
                <p className="text-[10px] font-black uppercase tracking-wider text-amber-300/80">
                  2d6 Temple Roll
                </p>
                <p className="text-sm font-black text-white tabular-nums">
                  {dice ? `${dice[0]} + ${dice[1]} = ${dice[0] + dice[1]}` : 'Ready to roll'}
                </p>
                <p className="text-[11px] font-bold text-emerald-300 tabular-nums">
                  {diceStepPreview ? `Moved +${diceStepPreview} tile${diceStepPreview > 1 ? 's' : ''}` : 'Advances +1 to +4 tiles'}
                </p>
              </div>
            </div>

            <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={rollDice}
                disabled={!active}
                className="stake-cta-primary inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-black disabled:opacity-40 sm:flex-none"
              >
                <Dices className="h-4 w-4" />
                Roll 2 Dice
              </motion.button>
              {active && position > 0 && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={cashOut}
                  className="flex-1 rounded-xl border border-amber-300/80 bg-amber-400/20 px-4 py-3 text-sm font-black text-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.22)] transition hover:bg-amber-400/30 sm:flex-none"
                >
                  Collect {formatCredits(liveReturn)}
                </motion.button>
              )}
            </div>
          </div>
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
                <Sparkles className="h-4 w-4 text-amber-300" /> Temple Path Won · {winBurst}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <p className="text-center text-xs font-semibold text-[var(--text-secondary)]" aria-live="polite">
          {message}
        </p>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Roll 2d6 / Collect / Enter Temple CTA */}
      <div
        data-mobile-thumb-bar="snakes-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active ? (
          <>
            <button
              type="button"
              onClick={rollDice}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Dices className="h-4 w-4 shrink-0" />
              <span className="truncate">Roll 2d6 · Tile {position}/9</span>
            </button>
            {position > 0 && (
              <button
                type="button"
                onClick={cashOut}
                className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-amber-300/80 bg-amber-400/20 px-3 py-2 text-xs font-black text-amber-200 active:scale-[0.97]"
              >
                <Crown className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span className="tabular-nums">{formatCredits(liveReturn)}</span>
              </button>
            )}
          </>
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
              <Dices className="h-4 w-4 shrink-0" />
              <span className="truncate">Enter Temple · {formatCredits(stake)}</span>
            </button>
          </>
        )}
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="snakes"
        gameTitle="Snakes"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
