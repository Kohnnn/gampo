import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Flame, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { PixiGridBackdrop, type PixiGridBackdropHandle } from '../../engines/grid'
import { nextInt } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, type OddsMode } from '../../core/oddsModeStore'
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
  readonly displayLabel: string
  readonly multiplier: number
  readonly pattern: string
}

export const DIAMOND_PAYTABLE: readonly DiamondPaytableRow[] = [
  { tier: '5 of a Kind', displayLabel: '5 of a Kind', multiplier: 50, pattern: '5 matching gems' },
  { tier: '4 of a Kind', displayLabel: '4 of a Kind', multiplier: 5, pattern: '4 matching gems' },
  { tier: 'Full House', displayLabel: 'Full House', multiplier: 4, pattern: '3 + 2 matching gems' },
  { tier: '3 of a Kind', displayLabel: '3 of a Kind', multiplier: 3, pattern: '3 matching gems' },
  { tier: '2 Pair', displayLabel: '2 Pair', multiplier: 2, pattern: 'Two distinct pairs' },
  { tier: '1 Pair', displayLabel: 'Pair', multiplier: 0.1, pattern: 'One matching pair' },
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

const TIER_BANNER_LABEL: Record<DiamondTier, string> = {
  '5 of a Kind': '5 of a Kind',
  '4 of a Kind': '4 of a Kind',
  'Full House': 'Full House',
  '3 of a Kind': '3 of a Kind',
  '2 Pair': '2 Pair',
  '1 Pair': 'Pair',
  'No Match': 'No Match',
}

export function evaluateDiamondHand(hand: readonly number[], oddsMode: OddsMode = 'strict'): DiamondHandEvaluation {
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

  const baseMult = TIER_MULTIPLIERS[tier]
  const multiplier = baseMult > 0 ? oddsPayoutMultiplier(baseMult, 0.97, oddsMode) : 0

  return {
    tier,
    multiplier,
    matchedValues,
    matchedIndices,
  }
}

/** Glossy 3D faceted SVG gem with radial sparkle burst rays */
function FacetedGemSvg({ gem, matched }: { gem: DiamondGem; matched: boolean }) {
  const gradId = `gem-facet-${gem.id}`
  return (
    <div className="relative flex items-center justify-center">
      {matched && (
        <motion.svg
          viewBox="0 0 120 120"
          aria-hidden="true"
          animate={{ rotate: 360, scale: [0.92, 1.08, 0.92] }}
          transition={{ rotate: { duration: 10, repeat: Infinity, ease: 'linear' }, scale: { duration: 1.8, repeat: Infinity } }}
          className="pointer-events-none absolute h-28 w-28 opacity-75"
        >
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <line
              key={deg}
              x1="60"
              y1="14"
              x2="60"
              y2="34"
              stroke={gem.accent}
              strokeWidth="2.4"
              strokeLinecap="round"
              transform={`rotate(${deg} 60 60)`}
            />
          ))}
        </motion.svg>
      )}
      <svg
        viewBox="0 0 80 80"
        fill="none"
        className={`relative z-10 h-16 w-16 sm:h-20 sm:w-20 ${matched ? 'drop-shadow-[0_0_22px_currentColor]' : 'drop-shadow-[0_10px_14px_rgba(0,0,0,0.65)]'}`}
        style={{ color: gem.accent }}
        aria-label={gem.name}
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="35%" stopColor={gem.accent} stopOpacity="1" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0.9" />
          </linearGradient>
        </defs>
        <polygon
          points="24,10 56,10 72,30 40,72 8,30"
          fill={`url(#${gradId})`}
          stroke="#ffffff"
          strokeOpacity="0.72"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <polygon points="24,10 56,10 58,28 22,28" fill="#ffffff" fillOpacity="0.38" />
        <polygon points="8,30 22,28 40,72" fill="#000000" fillOpacity="0.22" />
        <polygon points="72,30 58,28 40,72" fill="#000000" fillOpacity="0.36" />
        <polygon points="22,28 58,28 40,72" fill={gem.accent} fillOpacity="0.48" />
        <path d="M30 16 L32 22 L38 24 L32 26 L30 32 L28 26 L22 24 L28 22 Z" fill="#ffffff" fillOpacity="0.92" />
      </svg>
    </div>
  )
}

const PEDESTAL_OFFSETS = [22, 10, 0, 10, 22] as const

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
  const oddsMode = oddsModeStore((state) => state.mode)
  const [hand, setHand] = useState<number[]>([])
  const [drawId, setDrawId] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [hotStreak, setHotStreak] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const backdropRef = useRef<PixiGridBackdropHandle>(null)
  const lastStakeRef = useRef(10)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const evaluation = useMemo(() => evaluateDiamondHand(hand, oddsMode), [hand, oddsMode])
  const effectivePaytable = useMemo(
    () =>
      DIAMOND_PAYTABLE.map((row) => ({
        ...row,
        multiplier: oddsPayoutMultiplier(row.multiplier, 0.97, oddsMode),
      })),
    [oddsMode],
  )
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
      setBigWin(null)
      lastStakeRef.current = stake
      const nextHand = Array.from({ length: 5 }, () => nextInt('diamonds:gem', DIAMOND_GEMS.length))
      const nextEval = evaluateDiamondHand(nextHand, oddsMode)
      const payout = round2(stake * nextEval.multiplier)
      const net = round2(payout - stake)
      const profitable = payout >= stake
      if (payout > 0) {
        creditReturn(payout, 'diamonds', { tier: nextEval.tier, multiplier: nextEval.multiplier })
      }
      setHand(nextHand)
      setRoundStake(stake)
      setDrawId((current) => current + 1)
      setHotStreak((prev) => (profitable ? prev + 1 : 0))

      const bigWinThreshold = getBigWinThreshold('diamonds')
      if (nextEval.multiplier >= bigWinThreshold) {
        setBigWin({ amount: payout, multiplier: nextEval.multiplier })
      }

      const result: BetResult = {
        id: `diamonds-${Date.now()}-${nextInt('diamonds:id', 99999)}`,
        game: 'diamonds',
        stake,
        payout,
        net,
        multiplier: nextEval.multiplier,
        won: profitable,
        createdAt: Date.now(),
        meta: {
          tier: nextEval.tier,
          gems: nextHand.map((idx) => DIAMOND_GEMS[idx]?.name ?? 'Diamond'),
        },
      }
      setResults((current) => [result, ...current].slice(0, 8))
      playSound(nextEval.multiplier >= bigWinThreshold ? 'bigwin' : payout > 0 ? 'win' : 'lose')
      return { profit: net, won: profitable }
    },
    [creditReturn, oddsMode, placeStake],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return drawHand(stake) ?? { profit: 0, won: false }
  }, [drawHand])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    drawHand(readDockStake(lastStakeRef.current))
  }, true)

  return (
    <GameWorkspace
      game="diamonds"
      onPlay={(stake) => drawHand(stake)}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={effectivePaytable[0]?.multiplier ?? 50}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">
            Combination Ladder
          </p>
          <div className="space-y-1 text-xs">
            {effectivePaytable.map((row) => {
              const active = hand.length === 5 && evaluation.tier === row.tier
              return (
                <div
                  key={row.tier}
                  className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 transition ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span>{row.displayLabel}</span>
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
      <div className="relative mx-auto w-full max-w-4xl space-y-5 overflow-hidden rounded-2xl border border-cyan-400/25 bg-[radial-gradient(ellipse_at_50%_20%,#1b2f45_0%,#0f1e2e_60%,#08111a_100%)] p-5 shadow-2xl">
        <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-75" intensity={1.35} />

        {/* Live Hand Rank Banner + Hot-Streak Pill + Recent Outcomes */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <motion.div
              key={`${drawId}-${evaluation.tier}`}
              initial={{ scale: 0.94, opacity: 0.7 }}
              animate={{ scale: 1, opacity: 1 }}
              className={`inline-flex items-center gap-2.5 rounded-full border px-4 py-1.5 text-xs font-black ${
                evaluation.multiplier >= 2
                  ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701] shadow-[0_0_20px_rgba(0,231,1,0.28)]'
                  : evaluation.multiplier > 0
                    ? 'border-[#ffce00]/60 bg-[#ffce00]/15 text-[#ffce00]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-primary)]'
              }`}
            >
              <span>{hand.length === 5 ? TIER_BANNER_LABEL[evaluation.tier] : 'Faceted Jewel Vault'}</span>
              <span className="opacity-50">·</span>
              <span className="tabular-nums">
                {formatMultiplier(evaluation.multiplier)}
                {hand.length === 5 && lastPayout > 0 ? ` (+${formatCredits(lastPayout)})` : ''}
              </span>
            </motion.div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-black tabular-nums transition ${
                hotStreak > 0
                  ? 'border-amber-400/70 bg-amber-400/20 text-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.3)]'
                  : 'border-white/15 bg-black/35 text-slate-400'
              }`}
            >
              <Flame className={`h-3.5 w-3.5 ${hotStreak > 0 ? 'text-orange-400' : 'text-slate-500'}`} />
              Hot Streak: {hotStreak}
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

        {/* 5 Staggered 3D Faceted Jewel Pedestals with Sparkle Burst Rays */}
        <div className="relative z-10 grid min-h-[260px] grid-cols-5 items-end gap-2.5 px-1 pb-2 pt-8 sm:gap-4">
          {Array.from({ length: 5 }, (_, slotIndex) => {
            const gemValue = hand[slotIndex]
            const hasGem = gemValue !== undefined
            const gem = hasGem ? DIAMOND_GEMS[gemValue] : undefined
            const isMatched = hasGem && matchedIndexSet.has(slotIndex)
            const isDimmed = hasGem && evaluation.matchedIndices.length > 0 && !isMatched
            const staggerY = PEDESTAL_OFFSETS[slotIndex]

            return (
              <div
                key={slotIndex}
                className="relative flex flex-col items-center justify-end"
                style={{ paddingBottom: `${staggerY}px` }}
              >
                {/* Rising radiant vertical glow beam behind matching gems */}
                {isMatched && gem && (
                  <motion.div
                    key={`beam-${drawId}-${slotIndex}`}
                    initial={{ opacity: 0, scaleY: 0.2 }}
                    animate={{ opacity: 0.9, scaleY: 1 }}
                    transition={{ duration: 0.35, ease: 'easeOut' }}
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-12 h-48 w-16 origin-bottom rounded-t-full blur-md sm:w-20"
                    style={{
                      background: `linear-gradient(180deg, transparent 0%, ${gem.accent}44 45%, ${gem.accent}bb 100%)`,
                    }}
                  />
                )}

                {/* Dropping Glossy Faceted 3D SVG Gem + Sparkle Burst Rays */}
                <motion.div
                  key={`${drawId}-${slotIndex}`}
                  initial={hasGem ? { opacity: 0, y: -56, scale: 0.72 } : false}
                  animate={{
                    opacity: isDimmed ? 0.42 : 1,
                    y: isMatched ? -10 : 0,
                    scale: isMatched ? 1.1 : 1,
                  }}
                  transition={{
                    type: 'spring',
                    stiffness: 320,
                    damping: 18,
                    delay: hasGem && !turboMode ? slotIndex * 0.06 : 0,
                  }}
                  className="relative z-20 mb-2 flex h-20 items-center justify-center sm:h-24"
                >
                  {gem ? (
                    <FacetedGemSvg gem={gem} matched={isMatched} />
                  ) : (
                    <div className="h-14 w-14 rounded-2xl border border-dashed border-white/15 bg-[#0f212e]/70" />
                  )}
                </motion.div>

                {/* Elevated 3D Faceted Jewel Pedestal */}
                <div
                  className="relative z-10 flex w-full flex-col items-center rounded-xl border bg-[linear-gradient(180deg,#304759_0%,#1c2e3d_52%,#111f2b_100%)] px-2 py-2.5 text-center shadow-[0_14px_26px_rgba(0,0,0,0.6),inset_0_2px_0_rgba(255,255,255,0.22)]"
                  style={{
                    borderColor: isMatched && gem ? gem.accent : 'rgba(255,255,255,0.12)',
                    boxShadow:
                      isMatched && gem
                        ? `0 0 26px ${gem.accent}60, inset 0 2px 0 rgba(255,255,255,0.32)`
                        : undefined,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="mb-1.5 h-1.5 w-11 rounded-full"
                    style={{
                      backgroundColor: isMatched && gem ? gem.accent : 'rgba(148,163,184,0.25)',
                      boxShadow: isMatched && gem ? `0 0 10px ${gem.accent}` : undefined,
                    }}
                  />
                  <span
                    className="truncate text-[10px] font-extrabold uppercase tracking-wider sm:text-[11px]"
                    style={{ color: gem ? gem.accent : 'var(--text-muted)' }}
                  >
                    {gem ? gem.name : `Slot ${slotIndex + 1}`}
                  </span>
                </div>
              </div>
            )
          })}
        </div>

        {/* Live 6-Tier Combination Ladder */}
        <div className="relative z-10 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {effectivePaytable.map((row) => {
            const isWinningTier = hand.length === 5 && evaluation.tier === row.tier
            return (
              <div
                key={row.tier}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 transition ${
                  isWinningTier
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/18 text-[var(--text-primary)] shadow-[0_0_20px_rgba(0,231,1,0.28)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/75 text-[var(--text-secondary)]'
                }`}
              >
                <div>
                  <p className="text-xs font-extrabold text-[var(--text-primary)]">{row.displayLabel}</p>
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
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: gem.accent, boxShadow: `0 0 8px ${gem.accent}` }}
              />
              <span className="text-[10px] font-semibold" style={{ color: gem.accent }}>
                {gem.name}
              </span>
            </div>
          ))}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="diamonds"
        gameTitle="Diamonds"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
