import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Target } from 'lucide-react'
import confetti from 'canvas-confetti'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { PixiDartboard } from '../../engines/showcase'
import { nextFloat } from '../../core/rng'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

const game: GameSlug = 'darts'
const tiers = [
  { id: 'easy', label: 'Easy', multiplier: 1.25, chance: 0.78 },
  { id: 'med', label: 'Medium', multiplier: 2.1, chance: 0.46 },
  { id: 'hard', label: 'Hard', multiplier: 4.2, chance: 0.23 },
  { id: 'expert', label: 'Expert', multiplier: 8.5, chance: 0.11 },
] as const

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-darts') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function DartsGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)

  const effectiveTiers = useMemo(
    () =>
      tiers.map((item) => ({
        ...item,
        multiplier: oddsPayoutMultiplier(item.multiplier, 0.96, oddsMode),
        chance: oddsWinChance(item.chance, oddsMode),
      })),
    [oddsMode],
  )

  const [tierId, setTierId] = useState<(typeof tiers)[number]['id']>('med')
  const [throwing, setThrowing] = useState(false)
  const [hit, setHit] = useState<number | null>(null)
  const [hitOutcome, setHitOutcome] = useState<boolean | null>(null)
  const [throwKey, setThrowKey] = useState(0)
  const [lastPayout, setLastPayout] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const lastStakeRef = useRef(10)
  const timerRef = useRef<number | null>(null)
  const tier = effectiveTiers.find((item) => item.id === tierId) ?? effectiveTiers[1]

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const executeThrow = useCallback(
    (stake: number): Promise<{ profit: number; won: boolean }> => {
      if (throwing || !placeStake(stake, game)) {
        return Promise.resolve({ profit: 0, won: false })
      }
      lastStakeRef.current = stake
      setBigWin(null)
      const success = nextFloat(`darts:${tier.id}:hit:${Date.now()}`) < tier.chance
      setHit(null)
      setHitOutcome(success)
      setThrowKey((k) => k + 1)
      setThrowing(true)
      playSound('deal')

      const flightMs = turboMode ? 240 : 720
      return new Promise((resolve) => {
        timerRef.current = window.setTimeout(() => {
          setThrowing(false)
          const payout = success ? round2(stake * tier.multiplier) : 0
          const net = round2(payout - stake)
          if (payout > 0) creditReturn(payout, game, { tier: tier.id, multiplier: tier.multiplier })
          setHit(success ? tier.multiplier : 0)
          setLastPayout(payout)
          playSound(success ? (tier.id === 'expert' || tier.id === 'hard' ? 'bigwin' : 'win') : 'lose')
          if (success && tier.multiplier >= getBigWinThreshold('darts')) {
            setBigWin({ amount: payout, multiplier: tier.multiplier })
          } else if (success && tier.multiplier >= 4) {
            confetti({ particleCount: 80, spread: 70, origin: { y: 0.55 } })
          }
          const result: BetResult = {
            id: `darts-${Date.now()}`,
            game,
            stake,
            payout,
            net,
            multiplier: success ? tier.multiplier : 0,
            won: success,
            createdAt: Date.now(),
            meta: { tier: tier.id, chance: tier.chance },
          }
          setResults((items) => [result, ...items].slice(0, 12))
          resolve({ profit: net, won: success })
        }, flightMs)
      })
    },
    [creditReturn, placeStake, throwing, tier, turboMode],
  )

  const onPlay = useCallback(
    (stake: number) => {
      void executeThrow(stake)
    },
    [executeThrow],
  )

  const onAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return executeThrow(stake)
  }, [executeThrow])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake(lastStakeRef.current))
  }, Boolean(bigWin) || !throwing)

  return (
    <GameWorkspace
      game={game}
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      activeRound={throwing}
      expectedMultiplier={tier.multiplier}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Target Ring Difficulty</span>
          <div className="grid grid-cols-2 gap-1.5">
            {effectiveTiers.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={throwing}
                onClick={() => {
                  setTierId(item.id)
                  setHit(null)
                  setHitOutcome(null)
                  playSound('click')
                }}
                className={`rounded-lg border px-2.5 py-2 text-left text-xs font-bold transition ${
                  tier.id === item.id
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                } disabled:opacity-45`}
              >
                <div className="flex items-center justify-between">
                  <span>{item.label}</span>
                  <span className="tabular-nums">{item.multiplier}×</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-4">
        {/* Recent Throws Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
            <Target className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
            {tier.label} · {tier.multiplier.toFixed(2)}× ({Math.round(tier.chance * 100)}%)
          </span>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((r) => (
              <span
                key={r.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-black tabular-nums ${
                  r.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                }`}
              >
                {r.won ? `${r.multiplier.toFixed(2)}×` : '0×'}
              </span>
            ))}
          </div>
        </div>

        {/* Difficulty Tier Selector Cards */}
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {effectiveTiers.map((item) => (
            <button
              type="button"
              key={item.id}
              onClick={() => {
                if (!throwing) {
                  setTierId(item.id)
                  setHit(null)
                  setHitOutcome(null)
                  playSound('click')
                }
              }}
              className={`rounded-xl border p-3 text-left transition ${
                tier.id === item.id
                  ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 shadow-[0_0_18px_rgba(255,206,0,0.18)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--text-muted)]'
              }`}
            >
              <div className="text-sm font-extrabold text-white">{item.label}</div>
              <div className="mt-0.5 text-xs text-[var(--text-secondary)]">{Math.round(item.chance * 100)}% zone</div>
              <div className="mt-1 text-lg font-black text-[var(--accent-gold)] tabular-nums">
                {item.multiplier.toFixed(2)}×
              </div>
            </button>
          ))}
        </div>

        {/* Luxury PixiJS Dartboard Stage */}
        <div className="flex items-center justify-center rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_50%_45%,rgba(255,206,0,0.08),rgba(6,10,16,0.92)_68%)] p-4">
          <PixiDartboard
            key={throwKey}
            throwing={throwing}
            multiplier={tier.multiplier}
            chance={tier.chance}
            hitOutcome={hitOutcome}
            tierLabel={tier.label}
            turbo={turboMode}
            onHit={() => undefined}
          />
        </div>

        {/* Live Telemetry Bar */}
        <AnimatePresence mode="wait">
          <motion.div
            key={`${throwing}-${hit}`}
            initial={{ opacity: 0.7 }}
            animate={{ opacity: 1 }}
            className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
              hit && hit > 0
                ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
            }`}
          >
            <span className="font-bold">
              {throwing
                ? 'Dart in flight toward target ring…'
                : hit === null
                  ? `${tier.label} zone armed (${Math.round(tier.chance * 100)}%) — throw from the dock`
                  : hit > 0
                    ? `Target Struck! ${hit.toFixed(2)}× (+${formatCredits(lastPayout)})`
                    : 'Dart landed outside the target zone'}
            </span>
            <span className="font-extrabold text-[var(--accent-gold)] tabular-nums">
              {Math.round(tier.chance * 100)}% zone
            </span>
          </motion.div>
        </AnimatePresence>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="darts"
        gameTitle="Darts"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
