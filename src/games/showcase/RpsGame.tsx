import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Flame, ShieldCheck, Sparkles, Swords, Trophy } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextFloat } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { formatCredits } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

type Choice = 'rock' | 'paper' | 'scissors'
type Outcome = 'idle' | 'win' | 'tie' | 'lose'

const CHOICES: readonly Choice[] = ['rock', 'paper', 'scissors']
const BEATS: Record<Choice, Choice> = { rock: 'scissors', paper: 'rock', scissors: 'paper' }
const CHOICE_META: Record<Choice, { label: string; beatsLabel: string; accent: string }> = {
  rock: { label: 'Rock', beatsLabel: 'Crushes Scissors', accent: 'from-amber-400/30 to-amber-600/10 border-amber-300/50 text-amber-200' },
  paper: { label: 'Paper', beatsLabel: 'Wraps Rock', accent: 'from-cyan-400/30 to-cyan-600/10 border-cyan-300/50 text-cyan-200' },
  scissors: { label: 'Scissors', beatsLabel: 'Cuts Paper', accent: 'from-emerald-400/30 to-emerald-600/10 border-emerald-300/50 text-emerald-200' },
}
const GAME: GameSlug = 'rps'

function SignGlyph({ choice, className = 'h-12 w-12' }: { choice: Choice; className?: string }) {
  if (choice === 'rock') {
    return (
      <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
        <polygon
          points="32,6 54,19 50,47 32,58 14,47 10,19"
          stroke="currentColor"
          strokeWidth="3"
          fill="currentColor"
          fillOpacity="0.16"
        />
        <polyline points="10,19 32,30 54,19" stroke="currentColor" strokeWidth="2.5" strokeOpacity="0.85" />
        <line x1="32" y1="30" x2="32" y2="58" stroke="currentColor" strokeWidth="2.5" strokeOpacity="0.85" />
        <polygon points="32,12 44,19 32,25 20,19" fill="currentColor" fillOpacity="0.35" />
      </svg>
    )
  }
  if (choice === 'paper') {
    return (
      <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
        <path
          d="M16 10 H40 L50 20 V54 H16 Z"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinejoin="round"
          fill="currentColor"
          fillOpacity="0.16"
        />
        <path d="M40 10 V20 H50" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
        <line x1="23" y1="29" x2="42" y2="29" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="23" y1="37" x2="42" y2="37" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="23" y1="45" x2="35" y2="45" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <circle cx="20" cy="46" r="8" stroke="currentColor" strokeWidth="3" fill="currentColor" fillOpacity="0.16" />
      <circle cx="44" cy="46" r="8" stroke="currentColor" strokeWidth="3" fill="currentColor" fillOpacity="0.16" />
      <line x1="25" y1="39" x2="47" y2="11" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <line x1="39" y1="39" x2="17" y2="11" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="32" cy="30" r="3" fill="currentColor" />
    </svg>
  )
}

function ArenaMedallion({
  choice,
  side,
  outcome,
}: {
  choice: Choice
  side: 'player' | 'rival'
  outcome: Outcome
}) {
  const isWinner = (side === 'player' && outcome === 'win') || (side === 'rival' && outcome === 'lose')
  const ringStyle =
    side === 'player'
      ? isWinner
        ? 'border-emerald-300 bg-emerald-400/20 text-emerald-200 shadow-[0_0_34px_rgba(16,185,129,0.55)]'
        : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200 shadow-[0_0_22px_rgba(16,185,129,0.22)]'
      : isWinner
        ? 'border-rose-300 bg-rose-500/20 text-rose-200 shadow-[0_0_34px_rgba(244,63,94,0.55)]'
        : 'border-gold-400/40 bg-gold-500/10 text-gold-200 shadow-[0_0_22px_rgba(245,196,81,0.22)]'

  return (
    <div className="flex flex-col items-center">
      <div className={`relative flex h-20 w-20 items-center justify-center rounded-full border-2 ${ringStyle} sm:h-32 sm:w-32`}>
        <div className="pointer-events-none absolute inset-1.5 rounded-full border border-white/15 sm:inset-2" />
        <SignGlyph choice={choice} className="h-10 w-10 sm:h-16 sm:w-16" />
      </div>
      <span className="mt-2 text-[9px] font-bold uppercase tracking-[0.18em] text-slate-400 sm:mt-3 sm:text-[10px] sm:tracking-[0.22em]">
        {side === 'player' ? 'Your Sign' : 'House Rival'}
      </span>
      <span className="mt-0.5 text-sm font-extrabold capitalize text-white sm:text-base">
        {CHOICE_META[choice].label}
      </span>
    </div>
  )
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-rps') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function RpsGame() {
  const [choice, setChoice] = useState<Choice>('rock')
  const [opponent, setOpponent] = useState<Choice>('scissors')
  const [dockStake, setDockStake] = useState(10)
  const [round, setRound] = useState(0)
  const [streak, setStreak] = useState(0)
  const [outcome, setOutcome] = useState<Outcome>('idle')
  const [lastPayout, setLastPayout] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])
  const lastStakeRef = useRef(10)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)

  const multiplier = useMemo(
    () => oddsPayoutMultiplier(Math.min(8, Number((1.8 + streak * 0.35).toFixed(2))), 0.98, oddsMode),
    [oddsMode, streak],
  )

  const onPlay = useCallback(
    (stake: number): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, GAME)) return null
      setBigWin(null)
      lastStakeRef.current = stake
      setDockStake(stake)
      playSound('duel', { volumeScale: 0.65 })
      triggerHaptic('spinKick')
      const winThreshold = oddsWinChance(1 / 3, oddsMode)
      const tieThreshold = Math.min(0.95, winThreshold + 1 / 3)
      const roll = nextFloat('rps:opponent')
      const losingEnemy = BEATS[choice]
      const winningEnemy = CHOICES.find((c) => BEATS[c] === choice) ?? 'rock'
      const enemy: Choice = roll < winThreshold ? losingEnemy : roll < tieThreshold ? choice : winningEnemy
      const nextRound = round + 1
      setOpponent(enemy)
      setRound(nextRound)

      const won = BEATS[choice] === enemy
      const tied = choice === enemy
      const nextOutcome: Outcome = won ? 'win' : tied ? 'tie' : 'lose'
      const payout = Math.round(((won ? stake * multiplier : tied ? stake * 0.25 : 0) + Number.EPSILON) * 100) / 100
      const net = Math.round((payout - stake + Number.EPSILON) * 100) / 100

      if (payout > 0) {
        creditReturn(payout, GAME, { choice, opponent: enemy, streak: won ? streak + 1 : streak })
      }

      const nextStreak = won ? streak + 1 : 0
      setStreak(nextStreak)
      setOutcome(nextOutcome)
      setLastPayout(payout)
      if (won && multiplier >= getBigWinThreshold('rps')) {
        setBigWin({ amount: payout, multiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else {
        playSound(won ? 'win' : tied ? 'click' : 'lose')
        triggerHaptic(won ? 'win' : tied ? 'tap' : 'mineBoom')
      }

      const result: BetResult = {
        id: `rps-${Date.now()}-${nextRound}`,
        game: GAME,
        stake,
        payout,
        net,
        multiplier: payout ? payout / stake : 0,
        won,
        createdAt: Date.now(),
        meta: { choice, opponent: enemy, tied },
      }
      setResults((items) => [result, ...items].slice(0, 8))
      return { profit: net, won }
    },
    [choice, creditReturn, multiplier, oddsMode, placeStake, round, streak],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return onPlay(stake) ?? { profit: 0, won: false }
  }, [onPlay])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake(lastStakeRef.current))
  }, true)

  const outcomeBanner =
    outcome === 'win'
      ? `VICTORY · ${CHOICE_META[choice].beatsLabel.toUpperCase()} · +${lastPayout.toFixed(2)} CR`
      : outcome === 'tie'
        ? `MIRRORED SIGN · 0.25x REFUND (+${lastPayout.toFixed(2)} CR)`
        : outcome === 'lose'
          ? `RIVAL TAKES ROUND · ${CHOICE_META[opponent].beatsLabel.toUpperCase()}`
          : 'SELECT YOUR SIGN & LAUNCH THE DUEL'

  const bannerTone =
    outcome === 'win'
      ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
      : outcome === 'tie'
        ? 'border-gold-400/45 bg-gold-500/15 text-gold-200'
        : outcome === 'lose'
          ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
          : 'border-white/10 bg-white/5 text-slate-300'

  return (
    <GameWorkspace
      game={GAME}
      onPlay={(stake) => onPlay(stake)}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={multiplier}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Your Sign</span>
          <div className="grid grid-cols-3 gap-1.5">
            {CHOICES.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setChoice(item)
                  playSound('click')
                  triggerHaptic('tap')
                }}
                className={`rounded-lg border py-2 text-xs font-extrabold capitalize transition ${
                  choice === item
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {CHOICE_META[item].label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {/* Neon Cyber-Duel RPS Cabinet */}
      <div className="relative mx-auto flex w-full max-w-3xl flex-col gap-4 overflow-x-clip rounded-3xl border-2 border-emerald-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(0,231,1,0.16)_0%,rgba(9,17,26,0.97)_48%,rgba(5,9,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(74,222,128,0.24)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-emerald-400 via-amber-300 to-rose-500"
        />

        {/* Outcome Banner + Recent Outcomes Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-500/12 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-emerald-200">
              <Sparkles className="h-3 w-3 text-emerald-300" />
              Cyber Duel
            </span>
            <motion.div
              key={`rps-banner-${round}`}
              initial={round > 0 && !reducedMotion ? { scale: 0.92 } : false}
              animate={{ scale: 1 }}
              className={`inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-extrabold tracking-wide ${bannerTone}`}
            >
              {outcome === 'win' ? (
                <Trophy className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              ) : outcome === 'tie' ? (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold)]" />
              ) : (
                <Swords className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">{outcomeBanner}</span>
            </motion.div>
          </div>

          <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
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

        {/* Animated VS Clash Stage */}
        <motion.div
          key={`rps-arena-pulse-${round}`}
          animate={
            round > 0 && !reducedMotion
              ? outcome === 'win'
                ? { scale: [1, 1.018, 1] }
                : outcome === 'lose'
                  ? { x: [0, -5, 5, -2, 0] }
                  : { scale: 1 }
              : { scale: 1, x: 0 }
          }
          transition={{ duration: 0.34 }}
          className={`relative overflow-hidden rounded-2xl border bg-[radial-gradient(circle_at_50%_45%,var(--bg-stage-glow),transparent_70%),#09131e] px-3 py-6 shadow-xl transition-colors sm:px-6 sm:py-8 ${
            outcome === 'win'
              ? 'border-[#00e701]/65 shadow-[0_0_28px_rgba(0,231,1,0.24)]'
              : outcome === 'lose'
                ? 'border-rose-500/50 shadow-[0_0_24px_rgba(237,65,99,0.22)]'
                : 'border-white/10'
          }`}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-transparent via-[var(--border)] to-transparent"
          />
          <div className="relative z-10 grid grid-cols-3 items-center gap-2 sm:gap-4">
            <motion.div
              key={`player-${round}-${choice}`}
              initial={round > 0 && !reducedMotion ? { x: -20, scale: 0.92 } : false}
              animate={{ x: [round > 0 && !reducedMotion ? 12 : 0, 0], scale: 1 }}
              transition={{ type: 'spring', stiffness: 320, damping: 18 }}
            >
              <ArenaMedallion choice={choice} side="player" outcome={outcome} />
            </motion.div>

            <div className="relative flex flex-col items-center justify-center">
              <motion.div
                key={`vs-${round}`}
                initial={reducedMotion ? false : { scale: 0.7, opacity: 0.6 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 300, damping: 16 }}
                className="relative flex h-16 w-16 items-center justify-center sm:h-20 sm:w-20"
              >
                <div
                  className={`absolute inset-0 rounded-full blur-2xl ${
                    outcome === 'win'
                      ? 'bg-[var(--accent-primary)]/40'
                      : outcome === 'lose'
                        ? 'bg-[var(--accent-danger)]/40'
                        : outcome === 'tie'
                          ? 'bg-[var(--accent-gold)]/40'
                          : 'bg-[var(--accent-secondary)]/20'
                  }`}
                />
                <div className="relative flex h-13 w-13 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] shadow-inner sm:h-16 sm:w-16">
                  <span className="text-lg font-black tracking-widest text-[var(--accent-gold)] sm:text-xl">VS</span>
                </div>
              </motion.div>
              <span className="mt-2 rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-[var(--text-secondary)] sm:px-2.5 sm:text-[10px] sm:tracking-[0.2em]">
                1/3 Fair
              </span>
            </div>

            <motion.div
              key={`rival-${round}-${opponent}`}
              initial={round > 0 && !reducedMotion ? { x: 20, scale: 0.92 } : false}
              animate={{ x: [round > 0 && !reducedMotion ? -12 : 0, 0], scale: 1 }}
              transition={{ type: 'spring', stiffness: 320, damping: 18 }}
            >
              <ArenaMedallion choice={opponent} side="rival" outcome={outcome} />
            </motion.div>
          </div>
        </motion.div>

        {/* Sign Selector Medallions */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          {CHOICES.map((item) => {
            const active = choice === item
            const meta = CHOICE_META[item]
            return (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setChoice(item)
                  playSound('click')
                  triggerHaptic('tap')
                }}
                className={`group flex flex-col items-center rounded-2xl border p-2.5 text-center transition sm:p-3.5 ${
                  active
                    ? `bg-gradient-to-b ${meta.accent} shadow-[0_0_20px_rgba(0,231,1,0.16)]`
                    : 'border-[var(--border)] bg-black/35 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-full border transition group-hover:scale-105 sm:h-11 sm:w-11 ${
                    active ? 'border-current bg-black/25' : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  <SignGlyph choice={item} className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <span className="mt-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-primary)] sm:mt-2 sm:text-xs sm:tracking-[0.16em]">
                  {meta.label}
                </span>
                <span className="mt-0.5 hidden text-[10px] text-[var(--text-muted)] sm:block">{meta.beatsLabel}</span>
              </button>
            )
          })}
        </div>

        {/* Streak Multiplier Meter */}
        <div className="rounded-2xl border border-white/10 bg-black/35 p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-[var(--accent-gold)]" />
              <span className="font-bold text-[var(--text-primary)]">Streak Multiplier</span>
              <span className="rounded-full bg-[var(--accent-primary)]/15 px-2 py-0.5 text-[11px] font-bold text-[var(--accent-primary)] tabular-nums">
                {streak} Streak
              </span>
            </div>
            <span className="text-lg font-black text-[var(--accent-gold)] tabular-nums">
              {multiplier.toFixed(2)}× <span className="text-xs font-normal text-[var(--text-muted)]">/ 8.00×</span>
            </span>
          </div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--bg-canvas)]">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[var(--accent-primary)] to-[var(--accent-gold)]"
              initial={false}
              animate={{ width: `${Math.min(100, (multiplier / 8) * 100)}%` }}
              transition={{ type: 'spring', stiffness: 200, damping: 24 }}
            />
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Rock | Paper | Scissors + Duel CTA */}
      <div
        data-mobile-thumb-bar="rps-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1.5">
          {CHOICES.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setChoice(item)
                playSound('click')
                triggerHaptic('tap')
              }}
              className={`min-h-[36px] rounded-xl border px-2 py-1 text-[11px] font-black capitalize transition active:scale-[0.97] ${
                choice === item
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {CHOICE_META[item].label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => onPlay(dockStake)}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <Swords className="h-4 w-4 shrink-0" />
          <span className="truncate">
            Duel {CHOICE_META[choice].label} ({multiplier.toFixed(2)}×) · {formatCredits(dockStake)}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="rps"
        gameTitle="Rock Paper Scissors"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
