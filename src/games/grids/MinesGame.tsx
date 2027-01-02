import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Crosshair, Flame, Grid2x2, Orbit, Plus, Shuffle, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace, AutoStrategyPanel } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { PixiGridBackdrop, type PixiGridBackdropHandle } from '../../engines/grid'
import { nextInt, shuffle } from '../../core/rng'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

export type MinesGridSize = 3 | 5 | 7

const MINES_GRID_CONFIG: Record<MinesGridSize, { label: string; totalTiles: number; maxMines: number }> = {
  3: { label: '3×3', totalTiles: 9, maxMines: 8 },
  5: { label: '5×5', totalTiles: 25, maxMines: 24 },
  7: { label: '7×7', totalTiles: 49, maxMines: 40 },
}

const MINES_GRID_OPTIONS: readonly MinesGridSize[] = [3, 5, 7]

type MinesPatternId = 'cross' | 'corners' | 'spiral' | 'random'

function buildClockwiseSpiral(n: number): number[] {
  const out: number[] = []
  let top = 0
  let bottom = n - 1
  let left = 0
  let right = n - 1
  while (top <= bottom && left <= right) {
    for (let c = left; c <= right; c += 1) out.push(top * n + c)
    top += 1
    for (let r = top; r <= bottom; r += 1) out.push(r * n + right)
    right -= 1
    if (top <= bottom) {
      for (let c = right; c >= left; c -= 1) out.push(bottom * n + c)
      bottom -= 1
    }
    if (left <= right) {
      for (let r = bottom; r >= top; r -= 1) out.push(r * n + left)
      left += 1
    }
  }
  return out
}

function getMinesPatternTiles(gridSize: MinesGridSize, patternId: MinesPatternId): number[] {
  const n = gridSize
  const total = n * n
  if (patternId === 'corners') {
    return [0, n - 1, total - n, total - 1]
  }
  if (patternId === 'cross') {
    const mid = Math.floor(n / 2)
    const set = new Set<number>()
    for (let c = 0; c < n; c += 1) set.add(mid * n + c)
    for (let r = 0; r < n; r += 1) set.add(r * n + mid)
    return Array.from(set).sort((a, b) => a - b)
  }
  if (patternId === 'spiral') {
    const coilLen = n === 3 ? 5 : n === 5 ? 9 : 13
    return buildClockwiseSpiral(n).slice(0, coilLen)
  }
  // random preset picks 3 unrevealed tiles dynamically via provably-fair shuffle at run time
  return []
}

const MINES_PATTERN_META: ReadonlyArray<{
  id: MinesPatternId
  label: string
}> = [
  { id: 'cross', label: 'Cross' },
  { id: 'corners', label: 'Corners' },
  { id: 'spiral', label: 'Spiral' },
  { id: 'random', label: 'Random' },
]

// Deterministic crimson detonation debris rays for bomb reveals
const BOMB_BLAST_RAYS = [
  { angle: 15, dist: 38, size: 7, color: '#ff2e55' },
  { angle: 60, dist: 34, size: 5, color: '#fb923c' },
  { angle: 105, dist: 40, size: 7, color: '#ff2e55' },
  { angle: 150, dist: 32, size: 5, color: '#fde047' },
  { angle: 195, dist: 38, size: 7, color: '#ff2e55' },
  { angle: 240, dist: 34, size: 5, color: '#fb923c' },
  { angle: 285, dist: 40, size: 7, color: '#ff2e55' },
  { angle: 330, dist: 32, size: 5, color: '#fde047' },
] as const

// Deterministic 8-ray faceted diamond spark burst geometry for safe gem reveals
const GEM_SPARKLE_RAYS = [
  { angle: 0, dist: 34, size: 6, color: '#86efac' },
  { angle: 45, dist: 28, size: 5, color: '#fde047' },
  { angle: 90, dist: 34, size: 6, color: '#00e701' },
  { angle: 135, dist: 28, size: 5, color: '#67e8f9' },
  { angle: 180, dist: 34, size: 6, color: '#86efac' },
  { angle: 225, dist: 28, size: 5, color: '#fde047' },
  { angle: 270, dist: 34, size: 6, color: '#00e701' },
  { angle: 315, dist: 28, size: 5, color: '#67e8f9' },
] as const

const GEM_GLINT_NEEDLES = [0, 90, 45, 135] as const

type ComboHeatTier = {
  level: 0 | 1 | 2 | 3
  label: string | null
  borderClass: string
  outerGlow: string
  insetGlow: string
  badgeClass: string
}

function getComboHeatTier(picks: number, inRound: boolean): ComboHeatTier {
  if (!inRound || picks < 3) {
    return {
      level: 0,
      label: null,
      borderClass: 'border-amber-400/20 shadow-[0_14px_36px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,224,130,0.14)]',
      outerGlow: 'transparent',
      insetGlow: 'inset 0 0 22px rgba(0, 231, 1, 0.16)',
      badgeClass: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
    }
  }
  if (picks >= 10) {
    return {
      level: 3,
      label: '10+ INFERNO',
      borderClass:
        'border-fuchsia-400/80 shadow-[0_0_52px_rgba(244,63,94,0.48),0_0_26px_rgba(232,121,249,0.34),inset_0_0_34px_rgba(244,63,94,0.24)]',
      outerGlow:
        'radial-gradient(ellipse at 50% 50%, rgba(244,63,94,0.32), rgba(217,70,239,0.18) 48%, transparent 74%)',
      insetGlow:
        'inset 0 0 46px rgba(244, 63, 94, 0.62), inset 0 0 20px rgba(251, 191, 36, 0.42)',
      badgeClass:
        'border-fuchsia-400/75 bg-gradient-to-r from-rose-500/30 via-fuchsia-500/25 to-amber-500/30 text-fuchsia-100 shadow-[0_0_16px_rgba(244,63,94,0.45)]',
    }
  }
  if (picks >= 6) {
    return {
      level: 2,
      label: '6+ BLAZING',
      borderClass:
        'border-orange-400/75 shadow-[0_0_42px_rgba(249,115,22,0.38),inset_0_0_28px_rgba(245,158,11,0.2)]',
      outerGlow:
        'radial-gradient(ellipse at 50% 50%, rgba(249,115,22,0.26), rgba(251,191,36,0.14) 50%, transparent 74%)',
      insetGlow:
        'inset 0 0 38px rgba(249, 115, 22, 0.52), inset 0 0 14px rgba(253, 224, 71, 0.34)',
      badgeClass:
        'border-orange-400/65 bg-orange-500/22 text-amber-100 shadow-[0_0_14px_rgba(249,115,22,0.35)]',
    }
  }
  return {
    level: 1,
    label: '3+ HEAT',
    borderClass:
      'border-emerald-400/65 shadow-[0_0_36px_rgba(0,231,1,0.28),inset_0_0_22px_rgba(0,231,1,0.16)]',
    outerGlow:
      'radial-gradient(ellipse at 50% 50%, rgba(0,231,1,0.22), rgba(251,191,36,0.12) 52%, transparent 74%)',
    insetGlow:
      'inset 0 0 30px rgba(0, 231, 1, 0.42), inset 0 0 12px rgba(251, 191, 36, 0.24)',
    badgeClass:
      'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 shadow-[0_0_12px_rgba(0,231,1,0.28)]',
  }
}

type TileState = {
  id: number
  kind: 'hidden' | 'gem' | 'bomb'
  revealed: boolean
  detonated?: boolean
  missed?: boolean
}

type WinBannerState = {
  multiplier: number
  profit: number
  payout: number
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-mines') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function makeInitialTiles(totalTiles: number): TileState[] {
  return Array.from({ length: totalTiles }, (_, index) => ({
    id: index,
    kind: 'hidden',
    revealed: false,
  }))
}

export function minesMultiplier(
  picks: number,
  mineCount: number,
  effectiveRtp = 0.97,
  totalTiles = 25,
): number {
  if (picks <= 0) return 1
  const safeTiles = Math.max(0, totalTiles - mineCount)
  if (picks > safeTiles || safeTiles <= 0) return 1
  // Exact combinatorial survival probability: C(N - M, k) / C(N, k)
  let survivalProbability = 1
  for (let step = 0; step < picks; step += 1) {
    survivalProbability *= (totalTiles - mineCount - step) / (totalTiles - step)
  }
  if (survivalProbability <= 0) return 1
  const maxCap = totalTiles > 25 ? 5000 : 500
  return round2(Math.min(maxCap, effectiveRtp / survivalProbability))
}

function formatCompactGc(amount: number): string {
  const safe = Number.isFinite(amount) ? round2(amount) : 0
  return Number.isInteger(safe) ? `${safe.toLocaleString()} GC` : `${safe.toFixed(2)} GC`
}

function EmeraldDiamondSprite({
  dimmed,
  reducedMotion,
}: {
  dimmed?: boolean
  reducedMotion?: boolean
}) {
  return (
    <span className="pointer-events-none relative flex h-[78%] w-[78%] items-center justify-center select-none">
      {!dimmed && (
        <span
          aria-hidden="true"
          className="absolute inset-1 rounded-full bg-[radial-gradient(circle,rgba(0,231,1,0.45)_0%,rgba(16,185,129,0.14)_52%,transparent_75%)] blur-[3px]"
        />
      )}
      <img
        src="/assets/games/originals/mines-diamond.webp"
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`relative z-10 h-full w-full object-contain transition-all ${
          dimmed
            ? 'opacity-45 saturate-50'
            : 'drop-shadow-[0_0_16px_rgba(0,231,1,0.85)] brightness-110'
        }`}
      />
      {!dimmed && !reducedMotion && (
        <motion.span
          aria-hidden="true"
          initial={{ x: '-130%', opacity: 0.9 }}
          animate={{ x: '150%', opacity: 0 }}
          transition={{ duration: 0.65, ease: 'easeOut' }}
          className="absolute inset-y-0 left-0 z-20 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-emerald-100/75 to-transparent"
        />
      )}
    </span>
  )
}

function GemBurstSparkles({ turbo }: { turbo: boolean }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible">
      {/* Crisp faceted diamond shockwave pop */}
      <motion.span
        initial={{ scale: 0.28, opacity: 0.95, rotate: 45 }}
        animate={{ scale: 1.54, opacity: 0, rotate: 45 }}
        transition={{ duration: turbo ? 0.16 : 0.42, ease: 'easeOut' }}
        className="absolute inset-2.5 rounded-[4px] border-2 border-emerald-200/95 shadow-[0_0_22px_rgba(0,231,1,0.9)]"
      />
      {/* Secondary circular neon burst ring */}
      <motion.span
        initial={{ scale: 0.35, opacity: 0.85 }}
        animate={{ scale: 1.78, opacity: 0 }}
        transition={{ duration: turbo ? 0.18 : 0.48, ease: 'easeOut' }}
        className="absolute inset-1.5 rounded-full border border-amber-200/75"
      />
      {/* Starlight diamond glint needles */}
      {GEM_GLINT_NEEDLES.map((deg) => (
        <motion.span
          key={`glint-${deg}`}
          initial={{ scaleX: 0.15, opacity: 0.95, rotate: deg }}
          animate={{ scaleX: 1.38, opacity: 0, rotate: deg }}
          transition={{ duration: turbo ? 0.14 : 0.34, ease: 'easeOut' }}
          className="absolute left-1/2 top-1/2 h-[2px] w-10 -ml-5 -mt-[1px] rounded-full bg-gradient-to-r from-transparent via-white to-transparent"
        />
      ))}
      {GEM_SPARKLE_RAYS.map((ray) => {
        const rad = (ray.angle * Math.PI) / 180
        const tx = Math.cos(rad) * ray.dist
        const ty = Math.sin(rad) * ray.dist
        return (
          <motion.span
            key={ray.angle}
            initial={{ x: 0, y: 0, scale: 1.2, opacity: 1, rotate: 45 }}
            animate={{ x: tx, y: ty, scale: 0.15, opacity: 0, rotate: 135 }}
            transition={{ duration: turbo ? 0.18 : 0.48, ease: 'easeOut' }}
            style={{
              width: ray.size,
              height: ray.size,
              backgroundColor: ray.color,
              boxShadow: `0 0 10px ${ray.color}`,
            }}
            className="absolute left-1/2 top-1/2 -ml-[3px] -mt-[3px] rounded-[1px]"
          />
        )
      })}
    </span>
  )
}

function BombBlastFX({ turbo }: { turbo: boolean }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible">
      <motion.span
        initial={{ scale: 0.3, opacity: 1 }}
        animate={{ scale: 2.1, opacity: 0 }}
        transition={{ duration: turbo ? 0.2 : 0.52, ease: 'easeOut' }}
        className="absolute inset-1 rounded-full border-[3px] border-rose-400 shadow-[0_0_26px_rgba(255,46,85,0.95)]"
      />
      <motion.span
        initial={{ scale: 0.2, opacity: 0.9 }}
        animate={{ scale: 1.65, opacity: 0 }}
        transition={{ duration: turbo ? 0.16 : 0.42, ease: 'easeOut' }}
        className="absolute inset-2 rounded-full bg-[radial-gradient(circle,rgba(254,202,202,0.85),rgba(255,46,85,0.55)_52%,transparent_75%)]"
      />
      {BOMB_BLAST_RAYS.map((ray) => {
        const rad = (ray.angle * Math.PI) / 180
        const tx = Math.cos(rad) * ray.dist
        const ty = Math.sin(rad) * ray.dist
        return (
          <motion.span
            key={ray.angle}
            initial={{ x: 0, y: 0, scale: 1.35, opacity: 1, rotate: 0 }}
            animate={{ x: tx, y: ty, scale: 0.15, opacity: 0, rotate: 180 }}
            transition={{ duration: turbo ? 0.2 : 0.5, ease: 'easeOut' }}
            style={{
              width: ray.size,
              height: ray.size,
              backgroundColor: ray.color,
              boxShadow: `0 0 12px ${ray.color}`,
            }}
            className="absolute left-1/2 top-1/2 -ml-[3px] -mt-[3px] rounded-full"
          />
        )
      })}
    </span>
  )
}

function NavalBombSprite({
  detonated,
  dimmed,
}: {
  detonated?: boolean
  dimmed?: boolean
}) {
  return (
    <span className="pointer-events-none relative flex h-[78%] w-[78%] items-center justify-center select-none">
      {detonated && (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-[radial-gradient(circle,rgba(255,46,85,0.7)_0%,rgba(249,115,22,0.28)_55%,transparent_75%)] blur-[4px]"
        />
      )}
      <img
        src="/assets/games/originals/mines-bomb.webp"
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`relative z-10 h-full w-full object-contain ${
          detonated
            ? 'drop-shadow-[0_0_22px_rgba(255,48,88,0.95)] brightness-110'
            : dimmed
              ? 'opacity-45 saturate-50'
              : 'drop-shadow-[0_0_10px_rgba(244,63,94,0.65)]'
        }`}
      />
    </span>
  )
}

export function MinesGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtp = oddsBoostedRtp(0.97, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  const [gridSize, setGridSize] = useState<MinesGridSize>(5)
  const [bombCount, setBombCount] = useState<number>(3)
  const [inRound, setInRound] = useState(false)
  const [picks, setPicks] = useState(0)
  const [cells, setCells] = useState<TileState[]>(() => makeInitialTiles(25))
  const [bombs, setBombs] = useState<Set<number>>(new Set())
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [winBanner, setWinBanner] = useState<WinBannerState | null>(null)
  const [detonationSeq, setDetonationSeq] = useState(0)
  const [detonatedOrigin, setDetonatedOrigin] = useState<{ xPct: number; yPct: number }>({ xPct: 50, yPct: 50 })
  const [hoveredPattern, setHoveredPattern] = useState<MinesPatternId | null>(null)
  const [patternSweeping, setPatternSweeping] = useState(false)
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(null)

  const gridConfig = MINES_GRID_CONFIG[gridSize]
  const totalTiles = gridConfig.totalTiles
  const maxMines = gridConfig.maxMines
  const mineCountOptions = useMemo(
    () => Array.from({ length: maxMines }, (_, idx) => idx + 1),
    [maxMines],
  )

  const strategyStakeRef = useRef(10)
  const outcomeSeqRef = useRef(0)
  const strategyStepTimerRef = useRef<number | null>(null)
  const patternTimerRef = useRef<number | null>(null)
  const backdropRef = useRef<PixiGridBackdropHandle>(null)

  // Live refs for synchronized sequential pattern reveals
  const inRoundRef = useRef(inRound)
  const cellsRef = useRef(cells)
  const bombsRef = useRef(bombs)
  const picksRef = useRef(picks)
  const roundStakeRef = useRef(roundStake)
  const bombCountRef = useRef(bombCount)
  const gridSizeRef = useRef<MinesGridSize>(gridSize)

  inRoundRef.current = inRound
  cellsRef.current = cells
  bombsRef.current = bombs
  picksRef.current = picks
  roundStakeRef.current = roundStake
  bombCountRef.current = bombCount
  gridSizeRef.current = gridSize

  const clearPatternTimer = useCallback(() => {
    if (patternTimerRef.current !== null) {
      window.clearTimeout(patternTimerRef.current)
      patternTimerRef.current = null
    }
    setPatternSweeping(false)
  }, [])

  const handleSelectGridSize = useCallback(
    (nextSize: MinesGridSize) => {
      if (inRoundRef.current || nextSize === gridSizeRef.current) return
      clearPatternTimer()
      playSound('click')
      triggerHaptic('tap')
      const nextCfg = MINES_GRID_CONFIG[nextSize]
      const clampedMines = Math.max(1, Math.min(nextCfg.maxMines, bombCountRef.current))
      const freshTiles = makeInitialTiles(nextCfg.totalTiles)
      gridSizeRef.current = nextSize
      bombCountRef.current = clampedMines
      cellsRef.current = freshTiles
      bombsRef.current = new Set()
      picksRef.current = 0
      setGridSize(nextSize)
      setBombCount(clampedMines)
      setCells(freshTiles)
      setBombs(new Set())
      setPicks(0)
      setWinBanner(null)
      setHoveredPattern(null)
    },
    [clearPatternTimer],
  )

  const handleApplyStrategyStake = useCallback((nextStake: number) => {
    const safe = round2(Math.max(1, nextStake))
    strategyStakeRef.current = safe
    setStrategyStake(safe)
  }, [])

  const handleStopStrategyAuto = useCallback(() => {
    if (strategyStepTimerRef.current !== null) {
      window.clearTimeout(strategyStepTimerRef.current)
      strategyStepTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      if (strategyStepTimerRef.current !== null) {
        window.clearTimeout(strategyStepTimerRef.current)
        strategyStepTimerRef.current = null
      }
      if (patternTimerRef.current !== null) {
        window.clearTimeout(patternTimerRef.current)
        patternTimerRef.current = null
      }
    }
  }, [])

  const safeTotal = totalTiles - bombCount
  const remainingTiles = totalTiles - picks
  const remainingSafe = Math.max(0, safeTotal - picks)
  const nextSafePct = remainingTiles > 0 ? Math.round((remainingSafe / remainingTiles) * 100) : 0
  const multiplier = useMemo(
    () => minesMultiplier(picks, bombCount, effectiveRtp, totalTiles),
    [picks, bombCount, effectiveRtp, totalTiles],
  )
  const nextTileMultiplier = useMemo(
    () => (picks < safeTotal ? minesMultiplier(picks + 1, bombCount, effectiveRtp, totalTiles) : multiplier),
    [picks, safeTotal, bombCount, effectiveRtp, totalTiles, multiplier],
  )
  const upcomingStreakSteps = useMemo(
    () =>
      ([1, 2, 3] as const).map((offset) => {
        const targetPick = picks + offset
        const available = targetPick <= safeTotal
        const stepMult = available ? minesMultiplier(targetPick, bombCount, effectiveRtp, totalTiles) : null
        let survivalProb = 1
        if (available) {
          for (let s = 0; s < offset; s += 1) {
            const remTiles = totalTiles - (picks + s)
            const remSafe = safeTotal - (picks + s)
            survivalProb *= remTiles > 0 ? remSafe / remTiles : 0
          }
        }
        return {
          offset,
          targetPick,
          available,
          multiplier: stepMult,
          winChancePct: available ? round2(survivalProb * 100) : 0,
        }
      }),
    [picks, safeTotal, bombCount, effectiveRtp, totalTiles],
  )
  const effectivePreviewStake = inRound && roundStake > 0 ? roundStake : readDockStake(10)
  const nextSafeProfit = round2(effectivePreviewStake * Math.max(0, nextTileMultiplier - 1))
  const profit = round2(roundStake * (multiplier - 1))
  const canCashOut = inRound && picks > 0

  const patternTileMap = useMemo(
    () => ({
      cross: getMinesPatternTiles(gridSize, 'cross'),
      corners: getMinesPatternTiles(gridSize, 'corners'),
      spiral: getMinesPatternTiles(gridSize, 'spiral'),
      random: [] as number[],
    }),
    [gridSize],
  )

  const previewTileSet = useMemo(() => {
    if (!hoveredPattern || hoveredPattern === 'random') return null
    return new Set(patternTileMap[hoveredPattern])
  }, [hoveredPattern, patternTileMap])

  // Escalating Combo Heat Aura tiers (3+ / 6+ / 10+ consecutive safe gems)
  const comboHeat = getComboHeatTier(picks, inRound)
  const dangerLevel = inRound
    ? Math.min(1, (picks / Math.max(1, Math.min(10, safeTotal))) * (0.72 + bombCount / 36))
    : 0

  const finish = useCallback(
    (
      payout: number,
      won: boolean,
      meta?: Record<string, unknown>,
      stakeOverride?: number,
    ) => {
      const stakeUsed = stakeOverride ?? roundStakeRef.current
      const net = round2(payout - stakeUsed)
      const result: BetResult = {
        id: `mines-${Date.now()}-${outcomeSeqRef.current}`,
        game: 'mines',
        stake: stakeUsed,
        payout,
        net,
        multiplier: payout > 0 ? round2(payout / Math.max(1, stakeUsed)) : 0,
        won,
        createdAt: Date.now(),
        meta,
      }
      setResults((current) => [result, ...current].slice(0, 8))
      outcomeSeqRef.current += 1
      setLastOutcome({ id: outcomeSeqRef.current, won, profit: net })
    },
    [],
  )

  const startRound = (amount: number): Set<number> | null => {
    if (inRoundRef.current || !placeStake(amount, 'mines')) return null
    clearPatternTimer()
    strategyStakeRef.current = amount
    setStrategyStake(amount)
    const activeTotalTiles = gridSizeRef.current * gridSizeRef.current
    const activeMines = Math.max(1, Math.min(MINES_GRID_CONFIG[gridSizeRef.current].maxMines, bombCountRef.current))
    const positions = shuffle('mines:bombs', Array.from({ length: activeTotalTiles }, (_, index) => index)).slice(
      0,
      activeMines,
    )
    const nextBombs = new Set(positions)
    const freshTiles = makeInitialTiles(activeTotalTiles)
    bombsRef.current = nextBombs
    cellsRef.current = freshTiles
    roundStakeRef.current = amount
    picksRef.current = 0
    inRoundRef.current = true

    setBombs(nextBombs)
    setCells(freshTiles)
    setRoundStake(amount)
    setPicks(0)
    setWinBanner(null)
    setInRound(true)
    playSound('deal')
    return nextBombs
  }

  const triggerStrategyRound = () => {
    if (inRound) return true
    const stake = strategyStakeRef.current
    const placedBombs = startRound(stake)
    if (!placedBombs) return false

    const activeGridSize = gridSizeRef.current
    const activeTotalTiles = activeGridSize * activeGridSize
    const chosen = nextInt(`mines:strategy:${Date.now()}:${outcomeSeqRef.current}`, activeTotalTiles)
    strategyStepTimerRef.current = window.setTimeout(() => {
      strategyStepTimerRef.current = null
      const isBomb = placedBombs.has(chosen)
      const nx = ((chosen % activeGridSize) + 0.5) / activeGridSize
      const ny = (Math.floor(chosen / activeGridSize) + 0.5) / activeGridSize
      backdropRef.current?.triggerBurst(
        nx,
        ny,
        isBomb ? '#ff2e55' : '#00e701',
        isBomb ? 'bomb' : 'gem',
      )

      if (isBomb) {
        playSound('explode')
        triggerHaptic('mineBoom')
        setDetonatedOrigin({ xPct: nx * 100, yPct: ny * 100 })
        setDetonationSeq((seq) => seq + 1)
        const revealedBoard = makeInitialTiles(activeTotalTiles).map((tile, idx) =>
          idx === chosen
            ? { ...tile, revealed: true, kind: 'bomb' as const, detonated: true }
            : {
                ...tile,
                revealed: true,
                kind: (placedBombs.has(idx) ? 'bomb' : 'gem') as 'bomb' | 'gem',
                missed: true,
              },
        )
        cellsRef.current = revealedBoard
        inRoundRef.current = false
        picksRef.current = 0
        bombsRef.current = new Set()
        setCells(revealedBoard)
        finish(0, false, { picks: 0, bombs: bombCount, gridSize: activeGridSize, strategyAuto: true }, stake)
        setWinBanner(null)
        setInRound(false)
        setPicks(0)
        setBombs(new Set())
        return
      }

      const sweepMultiplier = minesMultiplier(1, bombCount, effectiveRtp, activeTotalTiles)
      const payout = round2(stake * sweepMultiplier)
      const collectedProfit = round2(payout - stake)
      creditReturn(payout, 'mines', {
        picks: 1,
        mines: bombCount,
        gridSize: activeGridSize,
        multiplier: sweepMultiplier,
        strategyAuto: true,
      })
      if (sweepMultiplier >= getBigWinThreshold('mines')) {
        setBigWin({ amount: payout, multiplier: sweepMultiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else {
        playSound('cashout')
        triggerHaptic('cashout')
      }
      const revealedWin = makeInitialTiles(activeTotalTiles).map((tile, idx) =>
        idx === chosen
          ? { ...tile, revealed: true, kind: 'gem' as const }
          : {
              ...tile,
              revealed: true,
              kind: (placedBombs.has(idx) ? 'bomb' : 'gem') as 'bomb' | 'gem',
              missed: true,
            },
      )
      cellsRef.current = revealedWin
      inRoundRef.current = false
      bombsRef.current = new Set()
      setCells(revealedWin)
      setPicks(1)
      setWinBanner({
        multiplier: sweepMultiplier,
        profit: collectedProfit,
        payout,
      })
      finish(
        payout,
        true,
        { picks: 1, mines: bombCount, gridSize: activeGridSize, multiplier: sweepMultiplier, strategyAuto: true },
        stake,
      )
      setInRound(false)
      setBombs(new Set())
    }, turboMode ? 120 : 260)
  }

  const cashOut = useCallback(
    (picksOverride?: number) => {
      const effectivePicks = picksOverride ?? picksRef.current
      if (!inRoundRef.current || effectivePicks <= 0) return
      clearPatternTimer()
      const currentStake = roundStakeRef.current
      const currentMines = bombCountRef.current
      const currentBombs = bombsRef.current
      const activeGridSize = gridSizeRef.current
      const activeTotalTiles = activeGridSize * activeGridSize
      const effectiveMultiplier = minesMultiplier(effectivePicks, currentMines, effectiveRtp, activeTotalTiles)
      const payout = round2(currentStake * effectiveMultiplier)
      const collectedProfit = round2(payout - currentStake)
      creditReturn(payout, 'mines', {
        picks: effectivePicks,
        mines: currentMines,
        gridSize: activeGridSize,
        multiplier: effectiveMultiplier,
      })
      if (effectiveMultiplier >= getBigWinThreshold('mines')) {
        setBigWin({ amount: payout, multiplier: effectiveMultiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else {
        playSound('cashout')
        triggerHaptic('cashout')
      }
      backdropRef.current?.triggerBurst(0.5, 0.5, '#00e701', 'win')
      finish(payout, true, {
        picks: effectivePicks,
        mines: currentMines,
        gridSize: activeGridSize,
        multiplier: effectiveMultiplier,
      }, currentStake)
      setWinBanner({
        multiplier: effectiveMultiplier,
        profit: collectedProfit,
        payout,
      })
      const revealedAll = cellsRef.current.map((tile, idx) =>
        tile.revealed
          ? tile
          : {
              ...tile,
              revealed: true,
              kind: (currentBombs.has(idx) ? 'bomb' : 'gem') as 'bomb' | 'gem',
              missed: true,
            },
      )
      cellsRef.current = revealedAll
      inRoundRef.current = false
      bombsRef.current = new Set()
      setCells(revealedAll)
      setInRound(false)
      setBombs(new Set())
    },
    [clearPatternTimer, creditReturn, effectiveRtp, finish],
  )

  const revealTile = useCallback(
    (index: number): 'gem' | 'bomb' | 'ignored' | 'cleared' => {
      if (!inRoundRef.current || cellsRef.current[index]?.revealed) return 'ignored'
      const currentBombs = bombsRef.current
      const activeGridSize = gridSizeRef.current
      const activeTotalTiles = activeGridSize * activeGridSize
      const isBomb = currentBombs.has(index)
      const nx = ((index % activeGridSize) + 0.5) / activeGridSize
      const ny = (Math.floor(index / activeGridSize) + 0.5) / activeGridSize
      backdropRef.current?.triggerBurst(nx, ny, isBomb ? '#ff2e55' : '#00e701', isBomb ? 'bomb' : 'gem')

      if (isBomb) {
        clearPatternTimer()
        playSound('explode')
        triggerHaptic('mineBoom')
        setDetonatedOrigin({ xPct: nx * 100, yPct: ny * 100 })
        setDetonationSeq((seq) => seq + 1)
        const revealedLoss = cellsRef.current.map((tile, idx) => {
          if (idx === index) {
            return { ...tile, revealed: true, kind: 'bomb' as const, detonated: true }
          }
          if (tile.revealed) return tile
          return {
            ...tile,
            revealed: true,
            kind: (currentBombs.has(idx) ? 'bomb' : 'gem') as 'bomb' | 'gem',
            missed: true,
          }
        })
        const clearedBeforeHit = picksRef.current
        cellsRef.current = revealedLoss
        inRoundRef.current = false
        picksRef.current = 0
        setCells(revealedLoss)
        finish(0, false, { picks: clearedBeforeHit, bombs: bombCountRef.current, gridSize: activeGridSize })
        setWinBanner(null)
        setInRound(false)
        setPicks(0)
        return 'bomb'
      }

      const clearedBefore = picksRef.current
      const nextPicks = clearedBefore + 1
      // Rising musical semitone pitch (1.0 + cleared * 0.06) on every consecutive safe diamond!
      const semitoneRate = Math.min(2.4, Number((1.0 + clearedBefore * 0.06).toFixed(3)))
      playSound('minesReveal', {
        step: Math.max(0, nextPicks - 1),
        rate: semitoneRate,
      })
      triggerHaptic('tap')

      const nextCells = cellsRef.current.map((tile, idx): TileState =>
        idx === index ? { ...tile, revealed: true, kind: 'gem' } : tile,
      )
      cellsRef.current = nextCells
      picksRef.current = nextPicks
      setCells(nextCells)
      setPicks(nextPicks)

      const maxSafe = activeTotalTiles - bombCountRef.current
      if (nextPicks >= maxSafe) {
        cashOut(nextPicks)
        return 'cleared'
      }
      return 'gem'
    },
    [cashOut, clearPatternTimer, finish],
  )

  const onTileClick = (index: number) => {
    if (patternSweeping) return
    revealTile(index)
  }

  const pickRandomTile = () => {
    if (!inRoundRef.current || patternSweeping) return
    const hiddenIndices = cellsRef.current
      .map((tile, idx) => (!tile.revealed ? idx : -1))
      .filter((idx) => idx >= 0)
    if (!hiddenIndices.length) return
    const chosen = hiddenIndices[nextInt(`mines:random:${Date.now()}:${picksRef.current}`, hiddenIndices.length)]
    revealTile(chosen)
  }

  const runPatternPreset = (patternId: MinesPatternId) => {
    if (!inRoundRef.current || patternSweeping) return
    let queue: number[]
    if (patternId === 'random') {
      const hiddenIndices = cellsRef.current
        .map((tile, idx) => (!tile.revealed ? idx : -1))
        .filter((idx) => idx >= 0)
      if (hiddenIndices.length === 0) return
      const burstCount = Math.min(3, hiddenIndices.length)
      queue = shuffle(
        `mines:pattern-random:${Date.now()}:${picksRef.current}`,
        hiddenIndices,
      ).slice(0, burstCount)
    } else {
      queue = getMinesPatternTiles(gridSizeRef.current, patternId).filter((idx) => !cellsRef.current[idx]?.revealed)
    }
    if (queue.length === 0) return

    clearPatternTimer()
    setPatternSweeping(true)
    const stepMs = turboMode ? 45 : 105

    const stepNext = (pos: number) => {
      if (!inRoundRef.current || pos >= queue.length) {
        setPatternSweeping(false)
        patternTimerRef.current = null
        return
      }
      const outcome = revealTile(queue[pos])
      if (outcome !== 'gem' || pos + 1 >= queue.length) {
        setPatternSweeping(false)
        patternTimerRef.current = null
        return
      }
      patternTimerRef.current = window.setTimeout(() => {
        stepNext(pos + 1)
      }, stepMs)
    }

    stepNext(0)
  }

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (canCashOut) {
      cashOut()
      return
    }
    if (!inRound) {
      startRound(readDockStake(roundStake || 10))
    }
  }, Boolean(bigWin) || !inRound || canCashOut)

  const boardAuraBorderClass =
    comboHeat.level > 0
      ? comboHeat.borderClass
      : dangerLevel >= 0.25
        ? 'border-amber-400/50 shadow-[0_0_30px_rgba(245,196,81,0.22),inset_0_0_18px_rgba(245,196,81,0.1)]'
        : comboHeat.borderClass

  const safePctToneClass =
    nextSafePct >= 70
      ? 'border-[#00e701]/50 bg-[#00e701]/15 text-[#86efac]'
      : nextSafePct >= 40
        ? 'border-amber-400/55 bg-amber-500/18 text-amber-200'
        : 'border-rose-500/55 bg-rose-500/20 text-rose-200'

  const minesWinStreak = useMemo(() => {
    let streak = 0
    for (const item of results) {
      if (item.won) streak += 1
      else break
    }
    return streak
  }, [results])

  const { hostMood, hostCallout } = useMemo<{ hostMood: TableHostMood; hostCallout: string }>(() => {
    if (inRound) {
      if (picks >= 4) {
        return {
          hostMood: 'tension',
          hostCallout: `${picks} GEMS DEEP · ${multiplier.toFixed(2)}×!`,
        }
      }
      return {
        hostMood: 'deal',
        hostCallout: `VAULT OPEN · ${picks} GEMS`,
      }
    }

    if (lastOutcome) {
      if (lastOutcome.won) {
        const cashedMult = winBanner?.multiplier ?? results[0]?.multiplier ?? 1
        const streakTag = minesWinStreak >= 2 ? ` · ${minesWinStreak} STREAK!` : ''
        if (cashedMult >= 5) {
          return {
            hostMood: 'bigwin',
            hostCallout: `VAULT CRACKED ${cashedMult.toFixed(2)}×${streakTag}`,
          }
        }
        return {
          hostMood: 'win',
          hostCallout: `CASHED ${cashedMult.toFixed(2)}×${streakTag}`,
        }
      }
      return {
        hostMood: 'bust',
        hostCallout: 'MINE DETONATED — FRESH BOARD!',
      }
    }

    return {
      hostMood: 'idle',
      hostCallout: 'PICK YOUR SAFE TILES!',
    }
  }, [inRound, lastOutcome, minesWinStreak, multiplier, picks, results, winBanner])

  return (
    <GameWorkspace
      game="mines"
      onPlay={(amount) => { startRound(amount) }}
      activeRound={inRound}
      onCashOut={canCashOut ? () => cashOut() : undefined}
      supportsAuto={false}
      expectedMultiplier={inRound ? nextTileMultiplier : minesMultiplier(1, bombCount, effectiveRtp, totalTiles)}
      results={results}
      stake={strategyStake}
      onStakeChange={handleApplyStrategyStake}
      betDockChildren={
        <div className="space-y-3">
          {/* Selectable Grid Size (3×3 | 5×5 | 7×7) */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] font-semibold">
              <span className="text-[var(--text-secondary)]">Grid Size</span>
              <span className="tabular-nums text-[var(--text-muted)]">
                {totalTiles} Tiles · 1–{maxMines} Mines
              </span>
            </div>
            <div
              role="group"
              aria-label="Mines grid size"
              className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-1"
            >
              {MINES_GRID_OPTIONS.map((size) => (
                <button
                  key={`dock-grid-${size}`}
                  type="button"
                  disabled={inRound}
                  aria-pressed={gridSize === size}
                  onClick={() => handleSelectGridSize(size)}
                  className={`rounded-md py-1.5 text-xs font-black tabular-nums transition ${
                    gridSize === size
                      ? 'bg-[var(--bg-surface)] text-amber-200 shadow-sm ring-1 ring-amber-400/50'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  } disabled:cursor-not-allowed disabled:opacity-45`}
                >
                  {MINES_GRID_CONFIG[size].label}
                </button>
              ))}
            </div>
          </div>

          {/* Mines Dropdown + Read-Only Gems Counter */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="mines-count-select"
                className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]"
              >
                Mines
              </label>
              <select
                id="mines-count-select"
                disabled={inRound}
                value={bombCount}
                onChange={(event) => {
                  setBombCount(Number(event.target.value))
                  playSound('click')
                }}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-extrabold tabular-nums text-white outline-none transition focus:border-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {mineCountOptions.map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">Gems</span>
              <div
                aria-label="Gems count"
                className="flex h-[34px] w-full items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 text-xs font-extrabold tabular-nums text-emerald-300"
              >
                {safeTotal}
              </div>
            </div>
          </div>

          {/* Compact Next Multiplier + Safe % + Total Profit Readout */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div className="min-w-0">
                <p className="truncate whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Next · {nextSafePct}% Safe
                </p>
                <p className="mt-0.5 truncate text-sm font-black tabular-nums text-[var(--accent-gold)]">
                  {formatMultiplier(nextTileMultiplier)}
                </p>
              </div>
              <div className="min-w-0 border-l border-[var(--border)] pl-2.5">
                <p className="truncate whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Profit ({formatMultiplier(multiplier)})
                </p>
                <p
                  className={`mt-0.5 truncate text-sm font-black tabular-nums ${
                    profit > 0 ? 'text-[var(--accent-primary)]' : 'text-white'
                  }`}
                >
                  {profit > 0 ? `+${formatCredits(profit)}` : formatCredits(0)}
                </p>
              </div>
            </div>
          </div>

          {/* 1-Tap Auto-Pattern Presets (Cross | Corners | Spiral | Random + Lucky Pick) */}
          <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-2.5">
            <div className="flex h-4 flex-nowrap items-center justify-between gap-1 overflow-hidden text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              <span className="inline-flex min-w-0 items-center gap-1 truncate">
                <Crosshair className="h-3 w-3 shrink-0 text-amber-300" />
                <span className="truncate">Auto-Patterns</span>
              </span>
              <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold normal-case text-[var(--text-muted)]">
                {inRound ? '1-Tap sweep' : 'Start round'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {MINES_PATTERN_META.map((pat) => {
                const hiddenTotal = cells.filter((c) => !c.revealed).length
                const unrevealedCount =
                  pat.id === 'random'
                    ? Math.min(3, hiddenTotal)
                    : patternTileMap[pat.id].filter((i) => !cells[i]?.revealed).length
                const disabled = !inRound || patternSweeping || unrevealedCount === 0
                const Icon =
                  pat.id === 'corners'
                    ? Grid2x2
                    : pat.id === 'cross'
                      ? Plus
                      : pat.id === 'spiral'
                        ? Orbit
                        : Shuffle
                return (
                  <button
                    key={pat.id}
                    type="button"
                    disabled={disabled}
                    onMouseEnter={() => setHoveredPattern(pat.id)}
                    onMouseLeave={() => setHoveredPattern(null)}
                    onClick={() => runPatternPreset(pat.id)}
                    className={`flex items-center justify-between gap-1 rounded-lg border px-2.5 py-2 text-[11px] font-extrabold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                      pat.id === 'random'
                        ? 'border-[#00e701]/40 bg-[#00e701]/12 text-[#86efac] hover:border-[#00e701]/75 hover:bg-[#00e701]/20'
                        : 'border-amber-400/25 bg-[var(--bg-input)] text-amber-100 hover:border-amber-300/65 hover:bg-amber-400/12'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Icon className={`h-3.5 w-3.5 ${pat.id === 'random' ? 'text-[#00e701]' : 'text-amber-300'}`} />
                      <span>{pat.label}</span>
                    </span>
                    <span className="rounded bg-black/35 px-1.5 py-0.5 text-[9.5px] tabular-nums text-amber-200/90">
                      {unrevealedCount}
                    </span>
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              disabled={!inRound || patternSweeping}
              onClick={pickRandomTile}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] font-extrabold text-cyan-200 transition hover:border-cyan-300/70 hover:bg-cyan-500/18 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Single Lucky Pick</span>
            </button>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
              {oddsCfg.shortLabel} Odds
            </span>
            <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
              {(effectiveRtp * 100).toFixed(1)}% RTP
            </span>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto flex w-full min-w-0 max-w-[520px] flex-col items-center justify-center gap-2.5 overflow-x-clip py-1">
        {/* Compact Aurelia Vault Host Top Bar */}
        <div className="relative z-20 flex w-full min-w-0 max-w-[476px] flex-wrap items-center justify-between gap-2 overflow-x-clip rounded-2xl border border-amber-400/30 bg-gradient-to-r from-[#1a1409]/95 via-[#131924]/95 to-[#1a1409]/95 px-2.5 py-1.5 shadow-[0_8px_22px_rgba(0,0,0,0.4)]">
          <div className="min-w-0 flex-1">
            <Live2DTableHost hostId="vault" mood={hostMood} callout={hostCallout} compact />
          </div>
          <div className="flex shrink-0 items-center gap-1.5 text-[10px] font-black uppercase tracking-wider tabular-nums">
            <span className="rounded-full border border-amber-400/35 bg-amber-400/12 px-2 py-0.5 text-amber-200">
              {gridConfig.label} · {bombCount}M
            </span>
          </div>
        </div>

        {/* High-Visibility NEXT Multiplier, Grid Selector & Safe % HUD Pill directly above the vault */}
        <div
          aria-live="polite"
          className="relative z-20 flex w-full max-w-[476px] flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-gradient-to-r from-[#121925]/95 via-[#182231]/95 to-[#121925]/95 px-3 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,224,130,0.2)] sm:px-3.5"
        >
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-black tabular-nums">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-black uppercase tracking-wide sm:px-2.5 sm:text-[11px] ${safePctToneClass}`}
            >
              <Sparkles className="h-3 w-3 shrink-0" />
              <span>
                NEXT {formatMultiplier(nextTileMultiplier)} · {nextSafePct}% SAFE
              </span>
            </span>
            <span className="text-[11px] font-extrabold text-[var(--accent-primary)]">
              +{formatCompactGc(nextSafeProfit)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black tabular-nums">
            {/* Compact Stage Grid Selector (3×3 | 5×5 | 7×7, disabled mid-round) */}
            <div
              data-mines-grid-selector="true"
              role="group"
              aria-label="Select mines board size"
              className="inline-flex items-center gap-0.5 rounded-full border border-white/12 bg-black/35 p-0.5"
            >
              {MINES_GRID_OPTIONS.map((size) => (
                <button
                  key={`stage-grid-${size}`}
                  type="button"
                  disabled={inRound}
                  aria-pressed={gridSize === size}
                  onClick={() => handleSelectGridSize(size)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-black transition disabled:cursor-not-allowed disabled:opacity-45 ${
                    gridSize === size
                      ? 'bg-amber-400 text-slate-950 shadow-[0_0_8px_rgba(251,191,36,0.45)]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {MINES_GRID_CONFIG[size].label}
                </button>
              ))}
            </div>

            {inRound && comboHeat.label && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 uppercase tracking-wider ${comboHeat.badgeClass} ${
                  comboHeat.level >= 2 && !reducedMotion ? 'animate-pulse' : ''
                }`}
              >
                <Flame
                  className={`h-3 w-3 ${
                    comboHeat.level === 3
                      ? 'text-fuchsia-300'
                      : comboHeat.level === 2
                        ? 'text-orange-300'
                        : 'text-emerald-300'
                  }`}
                />
                {comboHeat.label}
              </span>
            )}
            {inRound && picks > 0 ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${
                  comboHeat.level >= 3
                    ? 'border-rose-400/55 bg-rose-500/20 text-rose-100'
                    : comboHeat.level >= 2
                      ? 'border-amber-400/50 bg-amber-500/18 text-amber-200'
                      : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {picks}/{safeTotal}
              </span>
            ) : (
              <span className="rounded-full border border-amber-400/20 bg-amber-400/10 px-2 py-0.5 text-amber-200/90">
                {bombCount}M · {safeTotal}G
              </span>
            )}
          </div>
        </div>

        {/* Live Next-Tile Multiplier Ribbon: Next +1, +2, +3 safe-step multipliers & exact win chance % */}
        <div
          data-mines-streak-ribbon="true"
          aria-label="Upcoming gem streak multipliers and win chances"
          className="grid w-full max-w-[476px] grid-cols-3 gap-1.5 rounded-xl border border-amber-400/25 bg-[#0c1320]/90 p-1.5"
        >
          {upcomingStreakSteps.map((step) => {
            const isImmediateNext = step.offset === 1
            const isHotStreak = inRound && picks > 0 && isImmediateNext
            return (
              <div
                key={`streak-step-${step.offset}`}
                className={`flex min-w-0 flex-col justify-between gap-0.5 rounded-lg border px-2 py-1 text-[10.5px] font-black tabular-nums transition-all duration-200 ${
                  !step.available
                    ? 'border-white/5 bg-black/20 text-slate-500'
                    : isHotStreak
                      ? 'border-amber-300/85 bg-gradient-to-r from-amber-500/24 to-yellow-400/16 text-amber-100 shadow-[0_0_16px_rgba(251,191,36,0.34)]'
                      : isImmediateNext
                        ? 'border-amber-400/45 bg-amber-400/10 text-amber-200'
                        : 'border-white/10 bg-[#121c2c]/85 text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="shrink-0 text-[9px] font-extrabold uppercase tracking-wider opacity-80">
                    {isImmediateNext ? 'Next +1' : `Step +${step.offset}`}
                  </span>
                  <span
                    className={`truncate text-[11px] ${
                      step.available
                        ? isImmediateNext
                          ? 'text-amber-300'
                          : 'text-white'
                        : 'text-slate-500'
                    }`}
                  >
                    {step.multiplier !== null ? formatMultiplier(step.multiplier) : 'MAX'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 text-[9px] font-bold">
                  <span className="text-slate-400">Win Chance</span>
                  <span
                    className={
                      !step.available
                        ? 'text-slate-600'
                        : step.winChancePct >= 65
                          ? 'text-emerald-300'
                          : step.winChancePct >= 35
                            ? 'text-amber-300'
                            : 'text-rose-300'
                    }
                  >
                    {step.available ? `${step.winChancePct.toFixed(1)}%` : '—'}
                  </span>
                </div>
              </div>
            )
          })}
        </div>

        {/* Escalating Combo Heat Aura + Obsidian Vault Frame */}
        <div className="relative flex w-full max-w-[488px] items-center justify-center overflow-hidden rounded-3xl p-1.5">
          {/* Outer Combo Heat Aura Halo (escalates at 3+ / 6+ / 10+ consecutive gems) */}
          {inRound && comboHeat.level > 0 && (
            <motion.div
              aria-hidden="true"
              animate={
                reducedMotion
                  ? { opacity: 0.5 + comboHeat.level * 0.14 }
                  : {
                      opacity: [0.38 + comboHeat.level * 0.1, 0.78 + comboHeat.level * 0.07, 0.38 + comboHeat.level * 0.1],
                      scale: [0.99, 1.015, 0.99],
                    }
              }
              transition={{
                duration: comboHeat.level === 3 ? 0.85 : comboHeat.level === 2 ? 1.15 : 1.55,
                repeat: Infinity,
                ease: 'easeInOut',
              }}
              className="pointer-events-none absolute inset-0 rounded-3xl blur-lg"
              style={{ background: comboHeat.outerGlow }}
            />
          )}

          <motion.div
            key={`mines-board-shake-${detonationSeq}`}
            animate={
              detonationSeq > 0 && !reducedMotion && !inRound
                ? {
                    x: [0, -8, 8, -5, 5, -2, 2, 0],
                    y: [0, 4, -4, 3, -2, 1, 0],
                    scale: [1, 0.985, 1.01, 0.995, 1],
                  }
                : { x: 0, y: 0, scale: 1 }
            }
            transition={{ duration: 0.38 }}
            className={`relative flex w-full items-center justify-center overflow-hidden rounded-2xl border bg-gradient-to-b from-[#0d1420]/95 via-[#090e17]/95 to-[#060910]/95 transition-all duration-300 ${
              gridSize === 7 ? 'p-2 sm:p-3.5' : 'p-3.5 sm:p-4'
            } ${boardAuraBorderClass}`}
          >
            <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-65" intensity={1.15} />

            {/* Escalating Combo Heat Inner Rim Aura */}
            {inRound && picks > 0 && (
              <motion.div
                aria-hidden="true"
                animate={
                  reducedMotion
                    ? { opacity: 0.35 + comboHeat.level * 0.18 + dangerLevel * 0.2 }
                    : {
                        opacity: [
                          0.26 + comboHeat.level * 0.12,
                          0.62 + comboHeat.level * 0.12,
                          0.26 + comboHeat.level * 0.12,
                        ],
                      }
                }
                transition={{
                  duration: Math.max(0.6, 1.75 - comboHeat.level * 0.34),
                  repeat: Infinity,
                  ease: 'easeInOut',
                }}
                className="pointer-events-none absolute inset-0 rounded-2xl"
                style={{ boxShadow: comboHeat.insetGlow }}
              />
            )}

            {/* Dramatic Crimson Shockwave Ring + Red Flash on Mine Detonation */}
            <AnimatePresence>
              {detonationSeq > 0 && !inRound && (
                <motion.div
                  key={`crimson-shockwave-${detonationSeq}`}
                  aria-hidden="true"
                  initial={{ opacity: reducedMotion ? 0.55 : 0.95 }}
                  animate={{ opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reducedMotion ? 0.25 : 0.68, ease: 'easeOut' }}
                  className="pointer-events-none absolute inset-0 z-30 overflow-hidden rounded-2xl"
                >
                  <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,46,85,0.32),rgba(190,18,60,0.48)_85%)]" />
                  {!reducedMotion && (
                    <>
                      <motion.span
                        initial={{ scale: 0.15, opacity: 1 }}
                        animate={{ scale: 3.6, opacity: 0 }}
                        transition={{ duration: 0.62, ease: 'easeOut' }}
                        style={{
                          left: `${detonatedOrigin.xPct}%`,
                          top: `${detonatedOrigin.yPct}%`,
                        }}
                        className="absolute h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full border-[4px] border-rose-400 shadow-[0_0_34px_rgba(255,46,85,0.95),inset_0_0_24px_rgba(255,46,85,0.55)]"
                      />
                      <motion.span
                        initial={{ scale: 0.1, opacity: 0.92 }}
                        animate={{ scale: 4.4, opacity: 0 }}
                        transition={{ duration: 0.74, delay: 0.06, ease: 'easeOut' }}
                        style={{
                          left: `${detonatedOrigin.xPct}%`,
                          top: `${detonatedOrigin.yPct}%`,
                        }}
                        className="absolute h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-300/85"
                      />
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Dynamic 3x3 / 5x5 / 7x7 3D Beveled Obsidian-and-Gold Tile Grid with 3D Flip Reveals */}
            <div
              className={`relative z-10 grid w-full [perspective:900px] ${
                gridSize === 3
                  ? 'max-w-[340px] grid-cols-3 gap-3 sm:gap-3.5'
                  : gridSize === 7
                    ? 'grid-cols-7 gap-1 sm:gap-1.5'
                    : 'grid-cols-5 gap-2.5 sm:gap-3'
              }`}
              role="grid"
              aria-label={`${gridSize} by ${gridSize} mines vault board`}
            >
              {cells.map((tile, index) => {
                const isGem = tile.revealed && tile.kind === 'gem'
                const isBomb = tile.revealed && tile.kind === 'bomb'
                const clickable = inRound && !tile.revealed && !patternSweeping
                const isPatternPreview = clickable && Boolean(previewTileSet?.has(index))
                const isCompact7 = gridSize === 7

                return (
                  <motion.button
                    key={`${gridSize}-${tile.id}`}
                    type="button"
                    disabled={!clickable}
                    onClick={() => onTileClick(index)}
                    aria-label={`Vault tile ${index + 1}`}
                    initial={false}
                    animate={
                      tile.revealed && !reducedMotion
                        ? tile.detonated
                          ? {
                              rotateY: [88, -10, 0],
                              scale: [1.24, 0.92, 1.06, 1],
                            }
                          : tile.missed
                            ? { rotateY: 0, scale: 1 }
                            : {
                                rotateY: [85, -12, 0],
                                scale: [0.72, 1.15, 0.96, 1],
                              }
                        : { rotateY: 0, scale: 1 }
                    }
                    transition={{ duration: turboMode ? 0.1 : 0.32, ease: 'easeOut' }}
                    className={`group relative flex aspect-square items-center justify-center overflow-visible transition-all duration-150 ${
                      isCompact7 ? 'rounded-lg' : 'rounded-xl'
                    } ${
                      isGem
                        ? tile.missed
                          ? 'border border-[#1e293b] bg-[#09111c]/85 opacity-55'
                          : 'border border-[#00e701]/70 bg-[radial-gradient(circle_at_50%_46%,rgba(0,231,1,0.40),rgba(7,24,22,0.96)_72%)] shadow-[inset_0_2px_12px_rgba(0,0,0,0.7),0_0_28px_rgba(0,231,1,0.38)]'
                        : isBomb
                          ? tile.detonated
                            ? 'border-2 border-rose-500 bg-[radial-gradient(circle_at_50%_50%,rgba(255,46,85,0.68),rgba(38,9,18,0.98)_72%)] shadow-[0_0_38px_rgba(244,63,94,0.85)]'
                            : 'border border-rose-500/25 bg-[#09111c]/85 opacity-55'
                          : isPatternPreview
                            ? 'cursor-pointer border-2 border-amber-300 bg-gradient-to-b from-amber-500/25 via-[#1c2536] to-[#0e1522] shadow-[0_0_20px_rgba(251,191,36,0.42),0_5px_0_#070a10]'
                            : clickable
                              ? isCompact7
                                ? 'cursor-pointer border border-amber-400/30 bg-gradient-to-b from-[#232d3f] via-[#151c29] to-[#0d121c] shadow-[0_3px_0_#070a10,inset_0_1px_0_rgba(255,225,140,0.24)] hover:-translate-y-0.5 hover:border-amber-300/65 active:translate-y-[2px]'
                                : 'cursor-pointer border border-amber-400/30 bg-gradient-to-b from-[#232d3f] via-[#151c29] to-[#0d121c] shadow-[0_6px_0_#070a10,0_7px_0_rgba(245,196,81,0.22),inset_0_1px_0_rgba(255,225,140,0.28)] hover:-translate-y-0.5 hover:border-amber-300/65 hover:from-[#2b374d] hover:via-[#1b2434] hover:to-[#111826] hover:shadow-[0_7px_0_#070a10,0_8px_14px_rgba(245,196,81,0.22),inset_0_1px_0_rgba(255,235,165,0.4)] active:translate-y-[4px] active:shadow-[0_2px_0_#070a10,inset_0_2px_6px_rgba(0,0,0,0.65)]'
                              : isCompact7
                                ? 'border border-amber-400/18 bg-gradient-to-b from-[#1e2636]/90 via-[#131925]/90 to-[#0c111a]/90 shadow-[0_3px_0_#070a10,inset_0_1px_0_rgba(255,225,140,0.14)] opacity-90'
                                : 'border border-amber-400/18 bg-gradient-to-b from-[#1e2636]/90 via-[#131925]/90 to-[#0c111a]/90 shadow-[0_5px_0_#070a10,inset_0_1px_0_rgba(255,225,140,0.16)] opacity-90'
                    }`}
                  >
                    {/* 3D Obsidian-and-Gold Bevel Sheen + Engraved Diamond Crest on Unrevealed Tiles */}
                    {!tile.revealed && (
                      <>
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute top-1 h-[2px] rounded-full bg-gradient-to-r from-transparent via-amber-200/40 to-transparent ${
                            isCompact7 ? 'inset-x-1' : 'inset-x-2'
                          }`}
                        />
                        {!isCompact7 && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-[5px] rounded-lg border border-amber-400/10 transition-colors group-hover:border-amber-300/30"
                          />
                        )}
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none rotate-45 rounded-[2px] border transition-all ${
                            isCompact7 ? 'h-1.5 w-1.5' : 'h-2.5 w-2.5'
                          } ${
                            isPatternPreview
                              ? 'scale-125 border-amber-200 bg-amber-300/45 shadow-[0_0_8px_#fde047]'
                              : 'border-amber-400/30 bg-amber-400/10 group-hover:scale-110 group-hover:border-amber-300/65 group-hover:bg-amber-300/20'
                          }`}
                        />
                      </>
                    )}

                    {isGem && !tile.missed && !reducedMotion && <GemBurstSparkles turbo={turboMode} />}
                    {isGem && (
                      <motion.span
                        initial={tile.missed || reducedMotion ? false : { scale: 0.35, opacity: 0.4 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: 'spring', stiffness: 520, damping: 18 }}
                        className="flex h-full w-full items-center justify-center"
                      >
                        <EmeraldDiamondSprite dimmed={tile.missed} reducedMotion={reducedMotion} />
                      </motion.span>
                    )}
                    {isBomb && tile.detonated && !reducedMotion && <BombBlastFX turbo={turboMode} />}
                    {isBomb && (
                      <motion.span
                        initial={tile.missed || reducedMotion ? false : { scale: 0.4, rotate: -14 }}
                        animate={tile.detonated ? { scale: [1.18, 0.96, 1], rotate: 0 } : { scale: 1, rotate: 0 }}
                        transition={{ duration: 0.25 }}
                        className="flex h-full w-full items-center justify-center"
                      >
                        <NavalBombSprite detonated={tile.detonated} dimmed={tile.missed} />
                      </motion.span>
                    )}
                  </motion.button>
                )
              })}
            </div>

            {/* Centered Floating Win Modal over Grid upon Collecting */}
            <AnimatePresence>
              {winBanner && !inRound && (
                <motion.button
                  type="button"
                  initial={{ opacity: 0, scale: 0.86 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  onClick={() => setWinBanner(null)}
                  aria-label={`Collected ${formatMultiplier(winBanner.multiplier)} for ${formatCredits(winBanner.payout)}`}
                  className="absolute z-40 flex min-w-[214px] flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[#121e28]/96 px-7 py-5 text-center shadow-[0_16px_48px_rgba(0,0,0,0.75),0_0_36px_rgba(0,231,1,0.38)] backdrop-blur-sm"
                >
                  <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                    {formatMultiplier(winBanner.multiplier)}
                  </span>
                  <span className="my-2.5 h-px w-16 bg-amber-400/35" aria-hidden="true" />
                  <span className="text-sm font-extrabold tabular-nums text-white">
                    +{formatCredits(winBanner.profit)}
                  </span>
                  <span className="mt-0.5 text-[11px] font-semibold tabular-nums text-[#b1bad3]">
                    Return {formatCredits(winBanner.payout)}
                  </span>
                </motion.button>
              )}
            </AnimatePresence>
          </motion.div>
        </div>

        {/* Compact Quick-Pattern Bar directly below board (permanently mounted for 0px shift between rounds) */}
        <div
          aria-label="Quick mines pattern controls"
          className={`flex min-h-[34px] w-full max-w-[476px] flex-wrap items-center justify-center gap-1.5 transition-opacity ${
            inRound ? 'opacity-100' : 'opacity-45'
          }`}
        >
          {MINES_PATTERN_META.map((pat) => {
            const hiddenTotal = cells.filter((c) => !c.revealed).length
            const remaining =
              pat.id === 'random'
                ? Math.min(3, hiddenTotal)
                : patternTileMap[pat.id].filter((i) => !cells[i]?.revealed).length
            return (
              <button
                key={`stage-${pat.id}`}
                type="button"
                disabled={!inRound || patternSweeping || remaining === 0}
                onMouseEnter={() => {
                  if (inRound) setHoveredPattern(pat.id)
                }}
                onMouseLeave={() => setHoveredPattern(null)}
                onClick={() => runPatternPreset(pat.id)}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-extrabold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  pat.id === 'random'
                    ? 'border-[#00e701]/45 bg-[#00e701]/14 text-[#86efac] hover:bg-[#00e701]/24'
                    : 'border-amber-400/35 bg-[#121925]/90 text-amber-100 hover:border-amber-300/75 hover:bg-amber-400/15'
                }`}
              >
                {pat.id === 'random' && <Shuffle className="h-3 w-3" />}
                <span>{pat.label}</span>
                <span className="text-[10px] opacity-85 tabular-nums">({remaining})</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Mines Presets + Lucky Pick / Collect / Start CTA */}
      <div
        data-mobile-thumb-bar="mines-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {canCashOut ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={patternSweeping}
              onClick={() => {
                triggerHaptic('tap')
                pickRandomTile()
              }}
              className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[#00e701]/45 bg-[#00e701]/14 px-3 py-2 text-xs font-extrabold text-[#86efac] active:scale-[0.97] disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5" />
              <span>Lucky</span>
            </button>
            <button
              type="button"
              onClick={() => cashOut()}
              className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-[#00e701] via-[#22c55e] to-[#facc15] px-3.5 py-2 text-xs font-black uppercase tracking-wider text-[#041407] shadow-[0_0_24px_rgba(0,231,1,0.4)] active:scale-[0.98]"
            >
              <span className="truncate">Collect {formatMultiplier(multiplier)}</span>
              <span className="shrink-0 rounded-lg bg-black/20 px-2 py-0.5 tabular-nums">
                {formatCredits(round2(roundStake * multiplier))}
              </span>
            </button>
          </div>
        ) : inRound ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={patternSweeping}
              onClick={() => {
                triggerHaptic('tap')
                pickRandomTile()
              }}
              className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[#00e701]/50 bg-[#00e701]/18 px-3.5 py-2 text-xs font-black text-[#86efac] active:scale-[0.97] disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5" />
              <span>Lucky Pick</span>
            </button>
            <div className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-xs font-extrabold text-amber-200">
              <span className="truncate">Tap vault tile</span>
              <span className="shrink-0 tabular-nums text-[var(--accent-primary)]">
                {formatMultiplier(nextTileMultiplier)}
              </span>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-1">
              {[1, 3, 5, Math.min(10, maxMines)]
                .filter((val, idx, arr) => val <= maxMines && arr.indexOf(val) === idx)
                .map((count) => (
                  <button
                    key={`mobile-mine-${count}`}
                    type="button"
                    onClick={() => {
                      playSound('click')
                      triggerHaptic('tap')
                      setBombCount(count)
                    }}
                    className={`min-h-[34px] rounded-xl border px-2 py-1 text-[11px] font-black tabular-nums transition active:scale-[0.97] ${
                      bombCount === count
                        ? 'border-amber-400/75 bg-amber-400/20 text-amber-200'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {count} {count === 1 ? 'Mine' : 'Mines'}
                  </button>
                ))}
            </div>
            <button
              type="button"
              onClick={() => { startRound(readDockStake(strategyStake)) }}
              className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Play ({bombCount}M · {MINES_GRID_CONFIG[gridSize].label}) · {formatCredits(strategyStake)}
              </span>
            </button>
          </>
        )}
      </div>

      <AutoStrategyPanel
        game="mines"
        currentStake={strategyStake}
        onApplyStake={handleApplyStrategyStake}
        lastOutcome={lastOutcome}
        onTriggerRound={triggerStrategyRound}
        isBusy={inRound}
        onStopAuto={handleStopStrategyAuto}
        autoRunHint="Auto-Run plays 1-gem sweeps; manual rounds also update stake & P&L"
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="mines"
        gameTitle="Mines"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
