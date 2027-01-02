import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Crown, Flame, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { PixiGridBackdrop, type PixiGridBackdropHandle } from '../../engines/grid'
import { nextInt } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, type OddsMode } from '../../core/oddsModeStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

const VAULT_CUTIN_MASCOT = '/assets/games/hosts/host-vault-win.webp?v=2120'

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

const SPARKLE_BURST_OFFSETS = [
  { x: -24, y: -22, delay: 0.02 },
  { x: 26, y: -18, delay: 0.08 },
  { x: -18, y: 14, delay: 0.14 },
  { x: 20, y: 16, delay: 0.18 },
] as const

/** Glossy 3D faceted SVG jewel with custom cut silhouette & radial sparkle cascade */
function FacetedGemSvg({ gem, matched, drawId, slotIndex }: { gem: DiamondGem; matched: boolean; drawId: number; slotIndex: number }) {
  const gradId = `gem-facet-${gem.id}-${slotIndex}`
  const specularId = `gem-spec-${gem.id}-${slotIndex}`
  return (
    <div className="relative flex items-center justify-center">
      {matched && (
        <motion.svg
          viewBox="0 0 120 120"
          aria-hidden="true"
          animate={{ rotate: 360, scale: [0.92, 1.1, 0.92] }}
          transition={{ rotate: { duration: 10, repeat: Infinity, ease: 'linear' }, scale: { duration: 1.7, repeat: Infinity } }}
          className="pointer-events-none absolute h-28 w-28 opacity-85"
        >
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <line
              key={deg}
              x1="60"
              y1="12"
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
      {/* Sparkle reveal cascade particles */}
      {SPARKLE_BURST_OFFSETS.map((sp, idx) => (
        <motion.span
          key={`${drawId}-${slotIndex}-sp-${idx}`}
          aria-hidden="true"
          initial={{ opacity: 0, x: 0, y: 0, scale: 0.3 }}
          animate={{
            opacity: matched ? [0, 1, 0] : [0, 0.75, 0],
            x: sp.x,
            y: sp.y,
            scale: matched ? [0.4, 1.35, 0.2] : [0.3, 0.95, 0.2],
          }}
          transition={{ duration: 0.65, delay: slotIndex * 0.05 + sp.delay, ease: 'easeOut' }}
          style={{ backgroundColor: idx % 2 === 0 ? '#fef9c3' : gem.accent, boxShadow: `0 0 10px ${gem.accent}` }}
          className="pointer-events-none absolute z-20 h-1.5 w-1.5 rotate-45"
        />
      ))}
      <svg
        viewBox="0 0 84 84"
        fill="none"
        className={`relative z-10 h-16 w-16 sm:h-20 sm:w-20 ${matched ? 'drop-shadow-[0_0_24px_currentColor]' : 'drop-shadow-[0_12px_16px_rgba(0,0,0,0.72)]'}`}
        style={{ color: gem.accent }}
        aria-label={gem.name}
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
            <stop offset="32%" stopColor={gem.accent} stopOpacity="1" />
            <stop offset="78%" stopColor={gem.accent} stopOpacity="0.72" />
            <stop offset="100%" stopColor="#090d1a" stopOpacity="0.92" />
          </linearGradient>
          <linearGradient id={specularId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.04" />
          </linearGradient>
        </defs>
        <polygon
          points="24,10 60,10 76,32 42,76 8,32"
          fill={`url(#${gradId})`}
          stroke="#ffffff"
          strokeOpacity="0.82"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <polygon points="24,10 60,10 62,30 22,30" fill={`url(#${specularId})`} />
        <polygon points="24,10 22,30 8,32" fill="#ffffff" fillOpacity="0.28" />
        <polygon points="60,10 76,32 62,30" fill="#000000" fillOpacity="0.18" />
        <polygon points="8,32 22,30 42,76" fill="#000000" fillOpacity="0.24" />
        <polygon points="76,32 62,30 42,76" fill="#000000" fillOpacity="0.4" />
        <polygon points="22,30 62,30 42,76" fill={gem.accent} fillOpacity="0.46" />
        <polygon points="32,30 52,30 42,60" fill="#ffffff" fillOpacity="0.22" />
        <path d="M31 15 L33 21 L39 23 L33 25 L31 31 L29 25 L23 23 L29 21 Z" fill="#ffffff" fillOpacity="0.96" />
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
  const [dockStake, setDockStake] = useState(10)
  const [hotStreak, setHotStreak] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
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
      setDockStake(stake)
      triggerHaptic('spinKick')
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

      if (nextEval.multiplier >= 10) {
        setCutIn({
          id: `diamonds-cutin-${Date.now()}-${nextInt('diamonds:cutin', 9999)}`,
          title: `${nextEval.multiplier}× 24K VAULT JACKPOT!`,
          subtitle: `${nextEval.tier} · +${formatCredits(payout)}`,
          badge: 'CROWN JEWELS',
          mascotSrc: VAULT_CUTIN_MASCOT,
          accentHex: '#fbbf24',
          secondaryHex: '#0e7490',
          durationMs: 920,
        })
      }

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
      triggerHaptic(nextEval.multiplier >= bigWinThreshold ? 'bigWin' : payout > 0 ? 'win' : 'tap')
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
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-300/80">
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
                      ? 'border-amber-300 bg-amber-400/20 text-white shadow-[0_0_16px_rgba(251,191,36,0.28)]'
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
      {/* 24K Vault Gem Showcase */}
      <div className="relative mx-auto w-full max-w-4xl space-y-5 overflow-x-clip overflow-y-hidden rounded-2xl border-2 border-amber-400/40 bg-[radial-gradient(ellipse_at_50%_14%,rgba(251,191,36,0.16)_0%,rgba(20,30,48,0.96)_42%,#090e1a_100%)] p-4 shadow-[inset_0_1px_0_rgba(253,230,138,0.32),0_24px_60px_rgba(0,0,0,0.65)] sm:p-5">
        <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-70" intensity={1.35} />

        {/* Vault Ceiling Spotlight Cone */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-[radial-gradient(ellipse_at_50%_0%,rgba(253,224,71,0.18)_0%,transparent_72%)]"
        />

        {/* Header: 24K Vault Crest + Live Hand Rank Banner + Hot-Streak Pill + Recent Outcomes */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/55 bg-gradient-to-r from-amber-500/20 via-yellow-400/15 to-amber-500/20 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.22)]">
              <Crown className="h-3 w-3 text-amber-300" />
              24K Vault Showcase
            </span>
            <motion.div
              key={`${drawId}-${evaluation.tier}`}
              initial={{ scale: 0.94, opacity: 0.7 }}
              animate={{ scale: 1, opacity: 1 }}
              className={`inline-flex items-center gap-2.5 rounded-full border px-4 py-1.5 text-xs font-black ${
                evaluation.multiplier >= 5
                  ? 'border-amber-300 bg-amber-400/22 text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.42)]'
                  : evaluation.multiplier >= 2
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701] shadow-[0_0_20px_rgba(0,231,1,0.28)]'
                    : evaluation.multiplier > 0
                      ? 'border-[#ffce00]/60 bg-[#ffce00]/15 text-[#ffce00]'
                      : 'border-white/15 bg-black/40 text-[var(--text-primary)]'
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
              Streak: {hotStreak}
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
                  item.multiplier >= 10
                    ? 'bg-gradient-to-r from-amber-300 to-yellow-400 text-[#1b1203] shadow-[0_0_12px_rgba(251,191,36,0.55)]'
                    : item.won
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                      : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(1)}×
              </span>
            ))}
          </div>
        </div>

        {/* Glowing Combo Paytable Highlight Bar (5-of-a-Kind 50× Featured!) */}
        <div className="relative z-10 grid grid-cols-3 gap-1.5 rounded-xl border border-amber-400/30 bg-[#0b101d]/85 p-2 shadow-inner sm:grid-cols-6">
          {effectivePaytable.map((row) => {
            const isHit = hand.length === 5 && evaluation.tier === row.tier
            const isJackpot = row.tier === '5 of a Kind'
            return (
              <motion.div
                key={`bar-${row.tier}`}
                animate={isHit ? { scale: [1, 1.06, 1] } : { scale: 1 }}
                transition={{ duration: 0.35 }}
                className={`relative overflow-hidden rounded-lg border px-2 py-1.5 text-center transition ${
                  isHit
                    ? 'border-amber-300 bg-gradient-to-b from-amber-400/30 to-amber-600/15 shadow-[0_0_22px_rgba(251,191,36,0.48)]'
                    : isJackpot
                      ? 'border-amber-400/45 bg-amber-500/10'
                      : 'border-white/10 bg-black/35'
                }`}
              >
                <span className={`block truncate text-[9px] font-extrabold uppercase tracking-wider ${isHit || isJackpot ? 'text-amber-200' : 'text-slate-400'}`}>
                  {row.displayLabel}
                </span>
                <strong className={`mt-0.5 block text-xs font-black tabular-nums ${isHit ? 'text-white' : isJackpot ? 'text-amber-300' : 'text-slate-200'}`}>
                  {row.multiplier}×
                </strong>
              </motion.div>
            )
          })}
        </div>

        {/* 5 Staggered Plush Velvet Display Pedestals with 24K Gold Trim */}
        <div className="relative z-10 grid min-h-[268px] grid-cols-5 items-end gap-2 px-1 pb-2 pt-8 sm:gap-4">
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
                    animate={{ opacity: 0.92, scaleY: 1 }}
                    transition={{ duration: 0.35, ease: 'easeOut' }}
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-12 h-52 w-16 origin-bottom rounded-t-full blur-md sm:w-20"
                    style={{
                      background: `linear-gradient(180deg, transparent 0%, ${gem.accent}44 45%, ${gem.accent}cc 100%)`,
                    }}
                  />
                )}

                {/* Dropping Glossy Faceted 3D SVG Gem + Sparkle Reveal Cascade */}
                <motion.div
                  key={`${drawId}-${slotIndex}`}
                  initial={hasGem ? { opacity: 0, y: -58, scale: 0.7 } : false}
                  animate={{
                    opacity: isDimmed ? 0.42 : 1,
                    y: isMatched ? -10 : 0,
                    scale: isMatched ? 1.1 : 1,
                  }}
                  transition={{
                    type: 'spring',
                    stiffness: 320,
                    damping: 18,
                    delay: hasGem && !turboMode ? slotIndex * 0.065 : 0,
                  }}
                  className="relative z-20 mb-2 flex h-20 items-center justify-center sm:h-24"
                >
                  {gem ? (
                    <FacetedGemSvg gem={gem} matched={isMatched} drawId={drawId} slotIndex={slotIndex} />
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-dashed border-amber-300/25 bg-[#1a1026]/70">
                      <Sparkles className="h-4 w-4 text-amber-300/35" />
                    </div>
                  )}
                </motion.div>

                {/* Plush Royal Velvet & 24K Gold Display Pedestal */}
                <div
                  className="relative z-10 flex w-full flex-col items-center overflow-hidden rounded-xl border bg-[linear-gradient(180deg,#4c1229_0%,#2b0a1b_44%,#150814_100%)] px-2 py-2.5 text-center shadow-[0_16px_28px_rgba(0,0,0,0.68),inset_0_2px_0_rgba(253,224,71,0.34)]"
                  style={{
                    borderColor: isMatched && gem ? gem.accent : 'rgba(251,191,36,0.35)',
                    boxShadow:
                      isMatched && gem
                        ? `0 0 28px ${gem.accent}68, inset 0 2px 0 rgba(255,255,255,0.38)`
                        : undefined,
                  }}
                >
                  {/* 24K Gold Cushion Lip */}
                  <span
                    aria-hidden="true"
                    className="mb-1.5 h-1.5 w-11 rounded-full"
                    style={{
                      backgroundColor: isMatched && gem ? gem.accent : 'rgba(251,191,36,0.45)',
                      boxShadow: isMatched && gem ? `0 0 12px ${gem.accent}` : '0 0 6px rgba(251,191,36,0.35)',
                    }}
                  />
                  <span
                    className="truncate text-[10px] font-extrabold uppercase tracking-wider sm:text-[11px]"
                    style={{ color: gem ? gem.accent : 'rgba(253,230,138,0.65)' }}
                  >
                    {gem ? gem.name : `Vault ${slotIndex + 1}`}
                  </span>
                </div>
              </div>
            )
          })}
        </div>

        {/* Live 6-Tier Combination Detail Cards */}
        <div className="relative z-10 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {effectivePaytable.map((row) => {
            const isWinningTier = hand.length === 5 && evaluation.tier === row.tier
            return (
              <div
                key={row.tier}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 transition ${
                  isWinningTier
                    ? 'border-amber-300 bg-amber-400/20 text-white shadow-[0_0_22px_rgba(251,191,36,0.34)]'
                    : 'border-amber-400/18 bg-[#0b101d]/80 text-[var(--text-secondary)]'
                }`}
              >
                <div>
                  <p className="text-xs font-extrabold text-[var(--text-primary)]">{row.displayLabel}</p>
                  <p className="text-[10px] text-[var(--text-muted)]">{row.pattern}</p>
                </div>
                <strong
                  className={`rounded-lg px-2 py-1 text-xs font-black tabular-nums ${
                    isWinningTier
                      ? 'bg-gradient-to-r from-amber-300 to-yellow-400 text-[#1a1102]'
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
        <div className="relative z-10 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-400/20 bg-[#0b101d]/75 px-3 py-2">
          <Sparkles className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
          {DIAMOND_GEMS.map((gem) => (
            <div
              key={gem.id}
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/40 px-2.5 py-1"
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

      {/* Sticky Mobile Thumb Action Bar (< md): Stake Step + Draw 5 Gems CTA */}
      <div
        data-mobile-thumb-bar="diamonds-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          onClick={() => {
            playSound('click')
            triggerHaptic('tap')
            const next = Math.max(1, round2(dockStake / 2))
            lastStakeRef.current = next
            setDockStake(next)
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
            const next = round2(dockStake * 2)
            lastStakeRef.current = next
            setDockStake(next)
          }}
          className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-black text-[var(--text-secondary)] active:scale-[0.97]"
        >
          2×
        </button>
        <button
          type="button"
          onClick={() => drawHand(readDockStake(dockStake))}
          className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="truncate">Draw 5 Gems · {formatCredits(dockStake)}</span>
        </button>
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />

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
