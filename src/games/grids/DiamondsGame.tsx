import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Gem, Sparkles } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { PixiGridBackdrop, type PixiGridBackdropHandle } from '../../engines/grid'
import { nextInt } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

export interface DiamondGem {
  readonly id: number
  readonly name: string
  readonly image: string
  readonly accent: string
}

export const DIAMOND_GEMS: readonly DiamondGem[] = [
  { id: 0, name: 'Diamond', image: '/assets/games/diamonds/gem-diamond.webp', accent: '#67e8f9' },
  { id: 1, name: 'Ruby', image: '/assets/games/diamonds/gem-ruby.webp', accent: '#fb7185' },
  { id: 2, name: 'Emerald', image: '/assets/games/diamonds/gem-emerald.webp', accent: '#34d399' },
  { id: 3, name: 'Amethyst', image: '/assets/games/diamonds/gem-amethyst.webp', accent: '#c084fc' },
  { id: 4, name: 'Topaz', image: '/assets/games/diamonds/gem-topaz.webp', accent: '#fbbf24' },
  { id: 5, name: 'Sapphire', image: '/assets/games/diamonds/gem-sapphire.webp', accent: '#60a5fa' },
] as const

export type DiamondTier =
  | '5 of a Kind'
  | '4 of a Kind'
  | 'Full House'
  | '3 of a Kind'
  | '2 Pair'
  | '1 Pair'
  | 'No Match'

export interface DiamondPaytableRow {
  readonly tier: Exclude<DiamondTier, 'No Match'>
  readonly multiplier: number
  readonly pattern: string
}

export const DIAMOND_PAYTABLE: readonly DiamondPaytableRow[] = [
  { tier: '5 of a Kind', multiplier: 50, pattern: '5 matching gems' },
  { tier: '4 of a Kind', multiplier: 5, pattern: '4 matching gems' },
  { tier: 'Full House', multiplier: 4, pattern: '3 + 2 matching gems' },
  { tier: '3 of a Kind', multiplier: 3, pattern: '3 matching gems' },
  { tier: '2 Pair', multiplier: 2, pattern: 'Two distinct pairs' },
  { tier: '1 Pair', multiplier: 0.1, pattern: 'One matching pair' },
] as const

export interface DiamondHandEvaluation {
  tier: DiamondTier
  multiplier: number
  matchedValues: number[]
  matchedIndices: number[]
}

const TIER_MULTIPLIERS: Record<DiamondTier, number> = {
  '5 of a Kind': 50,
  '4 of a Kind': 5,
  'Full House': 4,
  '3 of a Kind': 3,
  '2 Pair': 2,
  '1 Pair': 0.1,
  'No Match': 0,
}

export function evaluateDiamondHand(hand: readonly number[]): DiamondHandEvaluation {
  if (hand.length !== 5) {
    return { tier: 'No Match', multiplier: 0, matchedValues: [], matchedIndices: [] }
  }

  const countMap = new Map<number, number>()
  for (const value of hand) {
    countMap.set(value, (countMap.get(value) ?? 0) + 1)
  }

  const counts = Array.from(countMap.values()).sort((a, b) => b - a)
  let tier: DiamondTier = 'No Match'
  if (counts[0] === 5) tier = '5 of a Kind'
  else if (counts[0] === 4) tier = '4 of a Kind'
  else if (counts[0] === 3 && counts[1] === 2) tier = 'Full House'
  else if (counts[0] === 3) tier = '3 of a Kind'
  else if (counts[0] === 2 && counts[1] === 2) tier = '2 Pair'
  else if (counts[0] === 2) tier = '1 Pair'

  const matchedValues = Array.from(countMap.entries())
    .filter(([, count]) => count >= 2)
    .map(([value]) => value)
  const matchedSet = new Set(matchedValues)
  const matchedIndices: number[] = []
  hand.forEach((value, index) => {
    if (matchedSet.has(value)) matchedIndices.push(index)
  })

  return {
    tier,
    multiplier: TIER_MULTIPLIERS[tier],
    matchedValues,
    matchedIndices,
  }
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-diamonds') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function DiamondsGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const [hand, setHand] = useState<number[]>([])
  const [drawId, setDrawId] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const backdropRef = useRef<PixiGridBackdropHandle>(null)
  const lastStakeRef = useRef(10)

  const evaluation = useMemo(() => evaluateDiamondHand(hand), [hand])
  const matchedIndexSet = useMemo(() => new Set(evaluation.matchedIndices), [evaluation.matchedIndices])
  const lastPayout = round2(roundStake * evaluation.multiplier)

  useEffect(() => {
    if (hand.length !== 5) return
    hand.forEach((gemIndex, slotIndex) => {
      const gem = DIAMOND_GEMS[gemIndex] ?? DIAMOND_GEMS[0]
      backdropRef.current?.triggerBurst((slotIndex + 0.5) / 5, 0.45, gem.accent, 'gem')
    })
  }, [drawId, hand])

  const drawHand = useCallback(
    (stake: number): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, 'diamonds')) return null
      lastStakeRef.current = stake
      const nextHand = Array.from({ length: 5 }, () => nextInt('diamonds:gem', DIAMOND_GEMS.length))
      const nextEval = evaluateDiamondHand(nextHand)
      const payout = round2(stake * nextEval.multiplier)
      const net = round2(payout - stake)
      if (payout > 0) {
        creditReturn(payout, 'diamonds', { tier: nextEval.tier, multiplier: nextEval.multiplier })
      }
      setHand(nextHand)
      setRoundStake(stake)
      setDrawId((current) => current + 1)

      const result: BetResult = {
        id: `diamonds-${Date.now()}-${nextInt('diamonds:id', 99999)}`,
        game: 'diamonds',
        stake,
        payout,
        net,
        multiplier: nextEval.multiplier,
        won: payout >= stake,
        createdAt: Date.now(),
        meta: {
          tier: nextEval.tier,
          gems: nextHand.map((idx) => DIAMOND_GEMS[idx]?.name ?? 'Diamond'),
        },
      }
      setResults((current) => [result, ...current].slice(0, 8))
      playSound(nextEval.multiplier >= 5 ? 'bigwin' : payout > 0 ? 'win' : 'lose')
      return { profit: net, won: payout >= stake }
    },
    [creditReturn, placeStake],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return drawHand(stake) ?? { profit: 0, won: false }
  }, [drawHand])

  return (
    <GameWorkspace
      game="diamonds"
      onPlay={(stake) => drawHand(stake)}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={50}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">
            Payout Tiers
          </p>
          <div className="space-y-1 text-xs">
            {DIAMOND_PAYTABLE.map((row) => {
              const active = hand.length === 5 && evaluation.tier === row.tier
              return (
                <div
                  key={row.tier}
                  className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 transition ${
                    active
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span>{row.tier}</span>
                  <strong className="text-[var(--accent-gold)] tabular-nums">
                    {row.multiplier}×
                  </strong>
                </div>
              )
            })}
          </div>
        </div>
      }
    >
      <div className="relative mx-auto w-full max-w-4xl space-y-5 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-2xl">
        <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-80" intensity={1.35} />

        {/* Top Row: Live Tier Pill + Recent Outcomes Pill Strip */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-1 text-xs font-extrabold text-[var(--text-primary)]">
              {hand.length === 5 ? evaluation.tier : '5-Gem Draw'}
            </span>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-black tabular-nums ${
                evaluation.multiplier >= 2
                  ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : evaluation.multiplier > 0
                    ? 'border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {formatMultiplier(evaluation.multiplier)}
              {hand.length === 5 ? ` · ${formatCredits(lastPayout)}` : ''}
            </span>
          </div>

          <div
            aria-label="Recent diamonds multipliers"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto"
          >
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(1)}×
              </span>
            ))}
          </div>
        </div>

        {/* Five-slot gem reveal stage */}
        <div className="relative z-10 grid grid-cols-5 gap-2.5 sm:gap-4">
          {Array.from({ length: 5 }, (_, slotIndex) => {
            const gemValue = hand[slotIndex]
            const hasGem = gemValue !== undefined
            const gem = hasGem ? DIAMOND_GEMS[gemValue] : undefined
            const isMatched = hasGem && matchedIndexSet.has(slotIndex)
            const isDimmed = hasGem && evaluation.matchedIndices.length > 0 && !isMatched

            return (
              <motion.div
                key={`${drawId}-${slotIndex}`}
                initial={hasGem ? { opacity: 0, y: -18, scale: 0.86 } : false}
                animate={{
                  opacity: isDimmed ? 0.5 : 1,
                  y: isMatched ? -4 : 0,
                  scale: isMatched ? 1.03 : 1,
                }}
                transition={{
                  type: 'spring',
                  stiffness: 300,
                  damping: 20,
                  delay: hasGem && !turboMode ? slotIndex * 0.055 : 0,
                }}
                className="relative flex aspect-[0.82] flex-col items-center justify-between overflow-hidden rounded-2xl border bg-[var(--bg-canvas)]/90 p-2.5 sm:p-3.5"
                style={{
                  borderColor: isMatched && gem ? gem.accent : 'var(--border)',
                  boxShadow:
                    isMatched && gem
                      ? `0 0 24px ${gem.accent}55, inset 0 0 16px ${gem.accent}2a`
                      : '0 8px 20px rgba(0,0,0,0.35)',
                }}
              >
                {isMatched && gem ? (
                  <span
                    className="rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#091019]"
                    style={{ backgroundColor: gem.accent }}
                  >
                    Match
                  </span>
                ) : (
                  <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                    #{slotIndex + 1}
                  </span>
                )}

                <div className="relative my-auto flex h-16 w-16 items-center justify-center sm:h-24 sm:w-24">
                  {gem ? (
                    <>
                      {isMatched && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-1 rounded-full blur-md"
                          style={{ backgroundColor: `${gem.accent}44` }}
                        />
                      )}
                      <img
                        src={gem.image}
                        alt={gem.name}
                        className="relative h-full w-full object-contain drop-shadow-[0_6px_14px_rgba(0,0,0,0.55)]"
                        draggable={false}
                      />
                    </>
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-surface)]/40 text-[var(--text-muted)] sm:h-16 sm:w-16">
                      <Gem className="h-7 w-7" />
                    </div>
                  )}
                </div>

                <span
                  className="truncate text-[11px] font-bold tracking-wide sm:text-xs"
                  style={{ color: gem ? gem.accent : 'var(--text-muted)' }}
                >
                  {gem ? gem.name : 'Sealed'}
                </span>
              </motion.div>
            )
          })}
        </div>

        {/* Full 6-tier payout table */}
        <div className="relative z-10 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {DIAMOND_PAYTABLE.map((row) => {
            const isWinningTier = hand.length === 5 && evaluation.tier === row.tier
            return (
              <div
                key={row.tier}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 transition ${
                  isWinningTier
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--text-primary)] shadow-[0_0_18px_rgba(0,231,1,0.22)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/75 text-[var(--text-secondary)]'
                }`}
              >
                <div>
                  <p className="text-xs font-bold text-[var(--text-primary)]">{row.tier}</p>
                  <p className="text-[10px] text-[var(--text-muted)]">{row.pattern}</p>
                </div>
                <strong
                  className={`rounded-lg px-2 py-1 text-xs font-black tabular-nums ${
                    isWinningTier
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                      : 'bg-[var(--bg-surface)] text-[var(--accent-gold)]'
                  }`}
                >
                  {row.multiplier}×
                </strong>
              </div>
            )
          })}
        </div>

        {/* Canonical 6-gem vault legend */}
        <div className="relative z-10 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 px-3 py-2">
          <Sparkles className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
          {DIAMOND_GEMS.map((gem) => (
            <div
              key={gem.id}
              className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1"
            >
              <img
                src={gem.image}
                alt={gem.name}
                className="h-4 w-4 object-contain"
                draggable={false}
              />
              <span className="text-[10px] font-semibold" style={{ color: gem.accent }}>
                {gem.name}
              </span>
            </div>
          ))}
        </div>
      </div>
    </GameWorkspace>
  )
}
