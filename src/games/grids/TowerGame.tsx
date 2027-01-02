import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Coins, Crown, Flame, ShieldAlert, Sparkles, Trophy } from 'lucide-react'
import { BigWinOverlay, GameWorkspace, AutoStrategyPanel } from '../../ui'
import { PixiGridBackdrop, type PixiGridBackdropHandle, type TowerFloor, type TowerTileState } from '../../engines/grid'
import { nextInt, shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  type OddsMode,
} from '../../core/oddsModeStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type TowerMode = 'easy' | 'medium' | 'hard' | 'expert' | 'master'

interface TowerRow {
  floor: number
  multiplier: number
  tiles: TowerTileState[]
  pickedTile?: number
}

const TOTAL_FLOORS = 9

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-tower') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

interface ModeConfig {
  label: string
  shortLabel: string
  tiles: number
  safe: number
  multipliers: readonly number[]
  accentHex: string
  borderClass: string
  badgeClass: string
  beamGradient: string
  frameBg: string
}

const MODES: Record<TowerMode, ModeConfig> = {
  easy: {
    label: '3 / 4 safe',
    shortLabel: 'Easy',
    tiles: 4,
    safe: 3,
    multipliers: [1.31, 1.74, 2.32, 3.1, 4.13, 5.51, 7.34, 9.79, 13.05],
    accentHex: '#10b981',
    borderClass: 'border-emerald-400/50',
    badgeClass: 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300',
    beamGradient: 'from-emerald-500/35 via-emerald-400/12 to-transparent',
    frameBg: 'bg-[radial-gradient(ellipse_at_50%_15%,rgba(16,185,129,0.2),rgba(8,19,26,0.96)_62%)]',
  },
  medium: {
    label: '2 / 3 safe',
    shortLabel: 'Medium',
    tiles: 3,
    safe: 2,
    multipliers: [1.47, 2.21, 3.31, 4.96, 7.44, 11.16, 16.74, 25.11, 37.67],
    accentHex: '#22d3ee',
    borderClass: 'border-cyan-400/50',
    badgeClass: 'border-cyan-400/60 bg-cyan-500/15 text-cyan-300',
    beamGradient: 'from-cyan-500/35 via-cyan-400/12 to-transparent',
    frameBg: 'bg-[radial-gradient(ellipse_at_50%_15%,rgba(34,211,238,0.2),rgba(8,19,28,0.96)_62%)]',
  },
  hard: {
    label: '1 / 2 safe',
    shortLabel: 'Hard',
    tiles: 2,
    safe: 1,
    multipliers: [1.96, 3.92, 7.84, 15.68, 31.36, 62.72, 125.44, 250.88, 501.76],
    accentHex: '#f59e0b',
    borderClass: 'border-amber-400/50',
    badgeClass: 'border-amber-400/60 bg-amber-500/15 text-amber-300',
    beamGradient: 'from-amber-500/35 via-amber-400/12 to-transparent',
    frameBg: 'bg-[radial-gradient(ellipse_at_50%_15%,rgba(245,158,11,0.2),rgba(20,16,12,0.96)_62%)]',
  },
  expert: {
    label: '1 / 3 safe',
    shortLabel: 'Expert',
    tiles: 3,
    safe: 1,
    multipliers: [2.94, 8.82, 26.46, 79.38, 238.14, 714.42, 2143.26, 6429.78, 19289.34],
    accentHex: '#fb923c',
    borderClass: 'border-orange-400/55',
    badgeClass: 'border-orange-400/60 bg-orange-500/15 text-orange-300',
    beamGradient: 'from-orange-500/35 via-orange-400/12 to-transparent',
    frameBg: 'bg-[radial-gradient(ellipse_at_50%_15%,rgba(249,115,22,0.22),rgba(22,12,14,0.96)_62%)]',
  },
  master: {
    label: '1 / 4 safe',
    shortLabel: 'Nightmare',
    tiles: 4,
    safe: 1,
    multipliers: [3.92, 15.68, 62.72, 250.88, 1003.52, 4014.08, 16056.32, 64225.28, 256901.12],
    accentHex: '#f43f5e',
    borderClass: 'border-rose-500/60',
    badgeClass: 'border-rose-500/65 bg-rose-500/20 text-rose-300',
    beamGradient: 'from-rose-500/40 via-rose-500/14 to-transparent',
    frameBg: 'bg-[radial-gradient(ellipse_at_50%_15%,rgba(244,63,94,0.24),rgba(24,8,14,0.97)_62%)]',
  },
}

const CORE_MODES: readonly TowerMode[] = ['easy', 'medium', 'hard', 'expert']
const MODE_LIST: readonly TowerMode[] = ['easy', 'medium', 'hard', 'expert', 'master']

// Deterministic shattering trap-door stone fragments for hazard trigger FX
const TRAP_SHATTER_SHARDS = [
  { tx: -34, ty: -22, rot: -52, w: 12, h: 7 },
  { tx: 32, ty: -26, rot: 48, w: 11, h: 6 },
  { tx: -28, ty: 24, rot: -84, w: 10, h: 6 },
  { tx: 36, ty: 20, rot: 72, w: 13, h: 7 },
  { tx: 0, ty: -30, rot: 26, w: 9, h: 5 },
  { tx: -12, ty: 28, rot: -36, w: 10, h: 5 },
] as const

function TempleGoldRelicSprite({
  dimmed,
  reducedMotion,
}: {
  dimmed?: boolean
  reducedMotion?: boolean
}) {
  return (
    <span className="pointer-events-none relative flex h-9 w-9 items-center justify-center select-none sm:h-10 sm:w-10">
      {!dimmed && (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-[radial-gradient(circle,rgba(255,206,0,0.65)_0%,rgba(245,158,11,0.18)_55%,transparent_75%)] blur-[3px]"
        />
      )}
      <img
        src="/assets/games/originals/gem-amber.webp"
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`relative z-10 h-full w-full object-contain ${
          dimmed
            ? 'opacity-40 saturate-50'
            : 'drop-shadow-[0_0_16px_rgba(255,206,0,0.92)] brightness-110'
        }`}
      />
      {!dimmed && !reducedMotion && (
        <motion.span
          aria-hidden="true"
          initial={{ x: '-140%', opacity: 0.9 }}
          animate={{ x: '160%', opacity: 0 }}
          transition={{ duration: 0.6, ease: 'easeOut' }}
          className="absolute inset-y-0 left-0 z-20 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-amber-100/85 to-transparent"
        />
      )}
    </span>
  )
}

function TempleTrapShatterTile({
  detonated,
  dimmed,
  reducedMotion,
}: {
  detonated?: boolean
  dimmed?: boolean
  reducedMotion?: boolean
}) {
  return (
    <span className="pointer-events-none relative flex h-9 w-9 items-center justify-center overflow-visible select-none sm:h-10 sm:w-10">
      {detonated && !reducedMotion && (
        <>
          {/* Splitting trap-door stone slabs */}
          <motion.span
            aria-hidden="true"
            initial={{ x: 0, rotate: 0, opacity: 0.95 }}
            animate={{ x: -24, rotate: -26, opacity: 0 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
            className="absolute left-0 top-1 h-7 w-4 rounded-sm border border-rose-400/70 bg-gradient-to-b from-slate-600 to-slate-900 shadow-md"
          />
          <motion.span
            aria-hidden="true"
            initial={{ x: 0, rotate: 0, opacity: 0.95 }}
            animate={{ x: 24, rotate: 26, opacity: 0 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
            className="absolute right-0 top-1 h-7 w-4 rounded-sm border border-rose-400/70 bg-gradient-to-b from-slate-600 to-slate-900 shadow-md"
          />
          {TRAP_SHATTER_SHARDS.map((shard, idx) => (
            <motion.span
              key={idx}
              aria-hidden="true"
              initial={{ x: 0, y: 0, rotate: 0, opacity: 1, scale: 1 }}
              animate={{ x: shard.tx, y: shard.ty, rotate: shard.rot, opacity: 0, scale: 0.35 }}
              transition={{ duration: 0.48, ease: 'easeOut' }}
              style={{ width: shard.w, height: shard.h }}
              className="absolute rounded-[2px] border border-amber-300/60 bg-gradient-to-br from-rose-500 to-slate-900 shadow-[0_0_8px_rgba(244,63,94,0.85)]"
            />
          ))}
        </>
      )}
      <img
        src="/assets/games/originals/mines-bomb.webp"
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`relative z-10 h-full w-full object-contain ${
          detonated
            ? 'drop-shadow-[0_0_20px_rgba(244,63,94,0.95)]'
            : dimmed
              ? 'opacity-40 saturate-50'
              : 'opacity-80 drop-shadow-[0_0_10px_rgba(244,63,94,0.55)]'
        }`}
      />
    </span>
  )
}

// Deterministic 8-ray sparkle burst geometry for safe-tile climb bursts
const CLIMB_BURST_RAYS = [
  { angle: 0, dist: 38, size: 6, color: '#fef08a' },
  { angle: 45, dist: 32, size: 5, color: '#00e701' },
  { angle: 90, dist: 36, size: 6, color: '#ffce00' },
  { angle: 135, dist: 32, size: 5, color: '#38bdf8' },
  { angle: 180, dist: 38, size: 6, color: '#fef08a' },
  { angle: 225, dist: 32, size: 5, color: '#00e701' },
  { angle: 270, dist: 36, size: 6, color: '#ffce00' },
  { angle: 315, dist: 32, size: 5, color: '#38bdf8' },
] as const

type ClimbBurstState = {
  seq: number
  floorIndex: number
  tileIndex: number
  cols: number
  multiplier: number
}

type TrapImpactState = {
  seq: number
  floorIndex: number
  tileIndex: number
  cols: number
}

function getAltitudeAura(activeFloor: number, inRound: boolean, accentHex: string) {
  if (activeFloor >= 8) {
    return {
      label: 'SUMMIT ZONE',
      glowColor: '#ffce00',
      rimShadow: '0 0 46px rgba(255,206,0,0.42), inset 0 0 36px rgba(255,206,0,0.22)',
      badgeClass: 'border-amber-300/75 bg-amber-400/22 text-amber-100',
    }
  }
  if (activeFloor >= 6) {
    return {
      label: 'HIGH ALTITUDE',
      glowColor: '#fb923c',
      rimShadow: '0 0 38px rgba(251,146,60,0.34), inset 0 0 28px rgba(251,191,36,0.18)',
      badgeClass: 'border-orange-400/65 bg-orange-500/20 text-orange-100',
    }
  }
  if (activeFloor >= 3) {
    return {
      label: 'ASCENDING',
      glowColor: accentHex,
      rimShadow: `0 0 32px ${accentHex}44, inset 0 0 24px ${accentHex}28`,
      badgeClass: 'border-cyan-400/55 bg-cyan-500/18 text-cyan-100',
    }
  }
  if (inRound && activeFloor >= 1) {
    return {
      label: 'CLIMBING',
      glowColor: '#00e701',
      rimShadow: '0 0 26px rgba(0,231,1,0.24), inset 0 0 18px rgba(0,231,1,0.14)',
      badgeClass: 'border-emerald-400/50 bg-emerald-500/18 text-emerald-200',
    }
  }
  return {
    label: 'BASE CAMP',
    glowColor: accentHex,
    rimShadow: '0 22px 54px rgba(0,0,0,0.55)',
    badgeClass: 'border-white/15 bg-black/35 text-slate-300',
  }
}

let climbAudioCtx: AudioContext | null = null

function playEscalatingChime(floorIndex: number, muted: boolean, volume: number) {
  if (muted || volume <= 0 || typeof window === 'undefined') return
  try {
    const AudioCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) return
    if (!climbAudioCtx) climbAudioCtx = new AudioCtor()
    if (climbAudioCtx.state === 'suspended') {
      void climbAudioCtx.resume().catch(() => {})
    }
    const baseFreq = 440 * Math.pow(1.12246, floorIndex)
    const osc = climbAudioCtx.createOscillator()
    const gain = climbAudioCtx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(baseFreq, climbAudioCtx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.18, climbAudioCtx.currentTime + 0.14)
    gain.gain.setValueAtTime(Math.min(0.16, volume * 0.18), climbAudioCtx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, climbAudioCtx.currentTime + 0.18)
    osc.connect(gain)
    gain.connect(climbAudioCtx.destination)
    osc.start()
    osc.stop(climbAudioCtx.currentTime + 0.19)
  } catch {
    // Optional audio enhancement
  }
}

function buildRows(mode: TowerMode, oddsMode: OddsMode = 'strict'): TowerRow[] {
  const cfg = MODES[mode]
  return cfg.multipliers.map((mult, idx) => ({
    floor: idx + 1,
    multiplier: oddsPayoutMultiplier(mult, 0.97, oddsMode),
    tiles: Array.from({ length: cfg.tiles }, () => 'hidden' as TowerTileState),
  }))
}

function revealRow(tiles: number, hazardIndexes: Set<number>, pickedTile?: number): TowerTileState[] {
  return Array.from({ length: tiles }, (_, idx): TowerTileState => {
    const isHazard = hazardIndexes.has(idx)
    if (pickedTile === idx) return isHazard ? 'danger' : 'safe'
    return isHazard ? 'missed-danger' : 'missed-safe'
  })
}

export function TowerGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const soundMuted = useWalletStore((state) => state.soundMuted)
  const volume = useWalletStore((state) => state.volume)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(97, oddsMode)

  const [mode, setMode] = useState<TowerMode>('easy')
  const [inRound, setInRound] = useState(false)
  const [activeFloor, setActiveFloor] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [rows, setRows] = useState<TowerRow[]>(() => buildRows('easy', oddsMode))
  const [hazards, setHazards] = useState<Set<number>[]>([])
  const [collapseCount, setCollapseCount] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const [climbBurst, setClimbBurst] = useState<ClimbBurstState | null>(null)
  const [trapImpact, setTrapImpact] = useState<TrapImpactState | null>(null)
  const [winBanner, setWinBanner] = useState<{ multiplier: number; profit: number; payout: number } | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(null)
  const [climbStreak, setClimbStreak] = useState(0)
  const [bestClimbStreak, setBestClimbStreak] = useState(0)
  const strategyStakeRef = useRef(10)
  const outcomeSeqRef = useRef(0)
  const strategyStepTimerRef = useRef<number | null>(null)
  const towerBackdropRef = useRef<PixiGridBackdropHandle>(null)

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
    }
  }, [])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  useEffect(() => {
    if (!collapsed) return undefined
    const timer = window.setTimeout(() => setCollapsed(false), 720)
    return () => window.clearTimeout(timer)
  }, [collapsed])

  useEffect(() => {
    if (!climbBurst) return undefined
    const timer = window.setTimeout(() => setClimbBurst(null), turboMode ? 280 : 620)
    return () => window.clearTimeout(timer)
  }, [climbBurst, turboMode])

  const config = MODES[mode]
  const effectiveMultipliers = useMemo(
    () => config.multipliers.map((m) => oddsPayoutMultiplier(m, 0.97, oddsMode)),
    [config.multipliers, oddsMode],
  )
  const multiplier = activeFloor > 0 ? effectiveMultipliers[Math.min(activeFloor - 1, TOTAL_FLOORS - 1)] : 1
  const nextMultiplier = effectiveMultipliers[Math.min(activeFloor, TOTAL_FLOORS - 1)]
  const summitMultiplier = effectiveMultipliers[TOTAL_FLOORS - 1]
  const profit = round2(roundStake * (multiplier - 1))
  const canCashOut = inRound && activeFloor > 0
  const ascentPct = Math.round((activeFloor / TOTAL_FLOORS) * 100)
  const altitudeAura = getAltitudeAura(activeFloor, inRound, config.accentHex)

  const handleModeChange = (nextMode: TowerMode) => {
    if (inRound) return
    setMode(nextMode)
    setActiveFloor(0)
    setRows(buildRows(nextMode, oddsMode))
    setHazards([])
    setWinBanner(null)
    setBigWin(null)
    setCollapsed(false)
    setClimbBurst(null)
    setTrapImpact(null)
    playSound('click')
    triggerHaptic('tap')
  }

  const startRound = (stake: number): Set<number>[] | null => {
    if (inRound || !placeStake(stake, 'tower')) return null
    strategyStakeRef.current = stake
    setStrategyStake(stake)
    setBigWin(null)
    setCollapsed(false)
    setClimbBurst(null)
    setTrapImpact(null)
    const cfg = MODES[mode]
    const hazardCount = cfg.tiles - cfg.safe
    const generatedHazards = Array.from({ length: TOTAL_FLOORS }, (_, floorIdx) => {
      const order = shuffle(
        `tower:${mode}:floor:${floorIdx}:${Date.now()}`,
        Array.from({ length: cfg.tiles }, (_, idx) => idx),
      )
      return new Set(order.slice(0, hazardCount))
    })
    setHazards(generatedHazards)
    setRoundStake(stake)
    setActiveFloor(0)
    setRows(buildRows(mode, oddsMode))
    setWinBanner(null)
    setInRound(true)
    playSound('deal')
    triggerHaptic('spinKick')
    return generatedHazards
  }

  const settle = (
    payout: number,
    won: boolean,
    meta?: Record<string, unknown>,
    stakeOverride?: number,
  ) => {
    const stakeUsed = stakeOverride ?? roundStake
    const mult = payout > 0 ? round2(payout / Math.max(1, stakeUsed)) : 0
    const net = round2(payout - stakeUsed)
    const result: BetResult = {
      id: `tower-${Date.now()}-${results.length}`,
      game: 'tower',
      stake: stakeUsed,
      payout,
      net,
      multiplier: mult,
      won,
      createdAt: Date.now(),
      meta,
    }
    setResults((current) => [result, ...current].slice(0, 10))
    setClimbStreak((prev) => {
      const next = won ? prev + 1 : 0
      setBestClimbStreak((best) => Math.max(best, next))
      return next
    })
    outcomeSeqRef.current += 1
    setLastOutcome({ id: outcomeSeqRef.current, won, profit: net })
    if (won && mult >= getBigWinThreshold('tower')) {
      setBigWin({ amount: payout, multiplier: mult })
    }
  }

  const triggerStrategyRound = () => {
    if (inRound) return true
    const stake = strategyStakeRef.current
    const generatedHazards = startRound(stake)
    if (!generatedHazards) return false

    const cfg = MODES[mode]
    const floorHazards = generatedHazards[0] ?? new Set<number>()
    const chosenTile = nextInt(`tower:strategy:${Date.now()}:${outcomeSeqRef.current}`, cfg.tiles)
    strategyStepTimerRef.current = window.setTimeout(() => {
      strategyStepTimerRef.current = null
      const hitHazard = floorHazards.has(chosenTile)

      if (hitHazard) {
        setRows(
          buildRows(mode, oddsMode).map((row, idx) => ({
            ...row,
            pickedTile: idx === 0 ? chosenTile : undefined,
            tiles: revealRow(cfg.tiles, generatedHazards[idx] ?? new Set(), idx === 0 ? chosenTile : undefined),
          })),
        )
        settle(0, false, { mode, floor: 1, strategyAuto: true }, stake)
        setWinBanner(null)
        setInRound(false)
        setClimbBurst(null)
        setTrapImpact({
          seq: Date.now(),
          floorIndex: 0,
          tileIndex: chosenTile,
          cols: cfg.tiles,
        })
        setCollapsed(true)
        setCollapseCount((c) => c + 1)
        playSound('explode')
        return
      }

      const floorMult = effectiveMultipliers[0] ?? 1.31
      const payout = round2(stake * floorMult)
      const collectedProfit = round2(payout - stake)
      creditReturn(payout, 'tower', { mode, floor: 1, multiplier: floorMult, strategyAuto: true })
      setClimbBurst({
        seq: Date.now(),
        floorIndex: 0,
        tileIndex: chosenTile,
        cols: cfg.tiles,
        multiplier: floorMult,
      })
      playEscalatingChime(0, soundMuted, volume)
      playSound('cashout')
      setRows(
        buildRows(mode, oddsMode).map((row, idx) => ({
          ...row,
          pickedTile: idx === 0 ? chosenTile : undefined,
          tiles: revealRow(cfg.tiles, generatedHazards[idx] ?? new Set(), idx === 0 ? chosenTile : undefined),
        })),
      )
      setActiveFloor(1)
      setWinBanner({ multiplier: floorMult, profit: collectedProfit, payout })
      settle(payout, true, { mode, floor: 1, multiplier: floorMult, strategyAuto: true }, stake)
      setInRound(false)
    }, turboMode ? 120 : 260)
  }

  const cashOut = () => {
    if (!canCashOut) return
    const payout = round2(roundStake * multiplier)
    const collectedProfit = round2(payout - roundStake)
    creditReturn(payout, 'tower', { mode, floor: activeFloor, multiplier })
    settle(payout, true, { mode, floor: activeFloor, multiplier })
    setInRound(false)
    setWinBanner({ multiplier, profit: collectedProfit, payout })
    setRows((current) =>
      current.map((row, index) => ({
        ...row,
        tiles: index < activeFloor ? row.tiles : revealRow(config.tiles, hazards[index] ?? new Set()),
      })),
    )
    playSound('cashout')
    triggerHaptic(multiplier >= getBigWinThreshold('tower') ? 'bigWin' : 'cashout')
  }

  const onTileClick = (floorIndex: number, tileIndex: number) => {
    if (!inRound || floorIndex !== activeFloor) return
    const rowHazards = hazards[floorIndex] ?? new Set<number>()
    const hitHazard = rowHazards.has(tileIndex)
    const nx = 0.24 + ((tileIndex + 0.5) / Math.max(1, config.tiles)) * 0.68
    const ny = ((TOTAL_FLOORS - 1 - floorIndex) + 0.5) / TOTAL_FLOORS
    towerBackdropRef.current?.triggerBurst(
      nx,
      ny,
      hitHazard ? '#ed4163' : floorIndex === TOTAL_FLOORS - 1 ? '#ffce00' : '#00e701',
      hitHazard ? 'bomb' : floorIndex === TOTAL_FLOORS - 1 ? 'win' : 'gem',
    )

    if (hitHazard) {
      setRows((current) =>
        current.map((row, idx) => ({
          ...row,
          pickedTile: idx === floorIndex ? tileIndex : row.pickedTile,
          tiles:
            idx === floorIndex
              ? revealRow(config.tiles, rowHazards, tileIndex)
              : idx < floorIndex
                ? row.tiles
                : revealRow(config.tiles, hazards[idx] ?? new Set()),
        })),
      )
      settle(0, false, { mode, floor: floorIndex + 1 })
      setWinBanner(null)
      setInRound(false)
      setClimbBurst(null)
      setTrapImpact({
        seq: Date.now(),
        floorIndex,
        tileIndex,
        cols: config.tiles,
      })
      setCollapsed(true)
      setCollapseCount((c) => c + 1)
      playSound('explode')
      triggerHaptic('mineBoom')
      return
    }

    const nextFloor = floorIndex + 1
    const clearedMult = effectiveMultipliers[floorIndex] ?? 1
    setClimbBurst({
      seq: Date.now(),
      floorIndex,
      tileIndex,
      cols: config.tiles,
      multiplier: clearedMult,
    })
    playEscalatingChime(floorIndex, soundMuted, volume)
    playSound('win')

    if (nextFloor >= TOTAL_FLOORS) {
      const topMultiplier = effectiveMultipliers[TOTAL_FLOORS - 1]
      const payout = round2(roundStake * topMultiplier)
      creditReturn(payout, 'tower', { mode, floor: TOTAL_FLOORS, complete: true, multiplier: topMultiplier })
      settle(payout, true, { mode, floor: TOTAL_FLOORS, complete: true, multiplier: topMultiplier })
      setRows((current) =>
        current.map((row, idx) => ({
          ...row,
          pickedTile: idx === floorIndex ? tileIndex : row.pickedTile,
          tiles: idx === floorIndex ? revealRow(config.tiles, rowHazards, tileIndex) : row.tiles,
        })),
      )
      setActiveFloor(TOTAL_FLOORS)
      setWinBanner({ multiplier: topMultiplier, profit: round2(payout - roundStake), payout })
      setInRound(false)
      playSound('bigwin')
      triggerHaptic('bigWin')
      return
    }

    triggerHaptic('win')

    setActiveFloor(nextFloor)
    setRows((current) =>
      current.map((row, idx) =>
        idx === floorIndex
          ? { ...row, pickedTile: tileIndex, tiles: revealRow(config.tiles, rowHazards, tileIndex) }
          : row,
      ),
    )
  }

  const boardFloors = useMemo<TowerFloor[]>(
    () =>
      rows.map((row, idx) => {
        const hasDanger = row.tiles.includes('danger')
        const hasSafe = row.tiles.includes('safe')
        const status: TowerFloor['status'] = hasDanger
          ? 'danger'
          : hasSafe
            ? 'safe'
            : inRound && idx === activeFloor
              ? 'active'
              : 'locked'
        return {
          label: `Floor ${row.floor}`,
          multiplier: effectiveMultipliers[idx] ?? row.multiplier,
          status,
          disabled: !inRound || idx !== activeFloor,
          tiles: row.tiles,
          pickedTile: row.pickedTile,
        }
      }),
    [activeFloor, effectiveMultipliers, inRound, rows],
  )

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

  return (
    <GameWorkspace
      game="tower"
      onPlay={(stake) => { startRound(stake) }}
      activeRound={inRound}
      onCashOut={canCashOut ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={nextMultiplier}
      results={results}
      stake={strategyStake}
      onStakeChange={handleApplyStrategyStake}
      betDockChildren={
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">Difficulty</span>
              <span className="font-bold text-[var(--text-muted)]">{config.label}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {MODE_LIST.map((key) => {
                const m = MODES[key]
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={inRound}
                    onClick={() => handleModeChange(key)}
                    className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                      key === 'master' ? 'col-span-2' : ''
                    } ${
                      mode === key
                        ? m.badgeClass
                        : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    } disabled:opacity-45`}
                  >
                    {m.shortLabel}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Current
              </p>
              <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-primary)]">
                {formatMultiplier(multiplier)}
              </p>
            </div>
            <div className="border-l border-[var(--border)] pl-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Next Floor
              </p>
              <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-gold)]">
                {formatMultiplier(nextMultiplier)}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
              {oddsCfg.shortLabel} Odds
            </span>
            <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>
      }
    >
      {/* Architectural Vertical Climbing Tower Stage with Glowing Altitude Progress Aura */}
      <motion.div
        key={`tower-stage-${collapseCount}`}
        animate={
          collapsed && !reducedMotion
            ? {
                x: [0, -11, 11, -8, 8, -4, 4, 0],
                y: [0, 5, -4, 3, -2, 1, 0],
                scale: [1, 0.985, 1.008, 0.995, 1],
              }
            : { x: 0, y: 0, scale: 1 }
        }
        transition={{ duration: 0.46 }}
        style={{
          boxShadow: collapsed
            ? '0 0 46px rgba(244,63,94,0.48), inset 0 0 36px rgba(244,63,94,0.28)'
            : altitudeAura.rimShadow,
        }}
        className={`relative mx-auto flex w-full max-w-[660px] flex-col gap-3.5 overflow-hidden rounded-2xl border-2 p-4 transition-all duration-300 sm:p-5 ${
          collapsed ? 'border-rose-500/85' : config.borderClass
        } ${config.frameBg}`}
      >
        {/* Rising Luminous Altitude Progress Aura Curtain (climbs smoothly with activeFloor) */}
        <motion.div
          aria-hidden="true"
          animate={{
            height: `${Math.max(10, ascentPct)}%`,
            opacity: activeFloor > 0 ? Math.min(0.88, 0.28 + ascentPct * 0.006) : 0.08,
          }}
          transition={{ duration: reducedMotion ? 0.1 : 0.45, ease: 'easeOut' }}
          className="pointer-events-none absolute inset-x-0 bottom-0"
          style={{
            background: `linear-gradient(to top, ${altitudeAura.glowColor}38 0%, ${altitudeAura.glowColor}16 55%, transparent 100%)`,
          }}
        />

        {/* Twin Edge Altitude Progress Light Rails */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-4 left-1.5 w-1 overflow-hidden rounded-full bg-white/10"
        >
          <motion.div
            animate={{ height: `${ascentPct}%` }}
            transition={{ duration: reducedMotion ? 0.1 : 0.35, ease: 'easeOut' }}
            className="absolute inset-x-0 bottom-0 rounded-full"
            style={{
              backgroundColor: altitudeAura.glowColor,
              boxShadow: `0 0 12px ${altitudeAura.glowColor}`,
            }}
          />
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-4 right-1.5 w-1 overflow-hidden rounded-full bg-white/10"
        >
          <motion.div
            animate={{ height: `${ascentPct}%` }}
            transition={{ duration: reducedMotion ? 0.1 : 0.35, ease: 'easeOut' }}
            className="absolute inset-x-0 bottom-0 rounded-full"
            style={{
              backgroundColor: altitudeAura.glowColor,
              boxShadow: `0 0 12px ${altitudeAura.glowColor}`,
            }}
          />
        </div>

        {/* Glowing Vertical Ascent Beams */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-6 w-24 bg-gradient-to-t blur-2xl transition-opacity duration-500 ${config.beamGradient}`}
          style={{ opacity: inRound ? 0.45 + ascentPct * 0.005 : 0.2 }}
        />
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 right-6 w-24 bg-gradient-to-t blur-2xl transition-opacity duration-500 ${config.beamGradient}`}
          style={{ opacity: inRound ? 0.45 + ascentPct * 0.005 : 0.2 }}
        />

        {/* Top Telemetry Bar + Difficulty Theme Pill + Recent Results */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-black uppercase tracking-wider ${config.badgeClass}`}>
              {mode === 'master' ? <Flame className="h-3.5 w-3.5" /> : null}
              {config.shortLabel}
            </span>
            <motion.span
              key={multiplier}
              initial={reducedMotion ? false : { scale: 0.9 }}
              animate={{ scale: 1 }}
              className="inline-flex items-center gap-2 rounded-full border border-[#ffce00]/45 bg-[#ffce00]/12 px-3.5 py-1 text-xs font-black text-[#ffce00] tabular-nums"
            >
              <span>{formatMultiplier(multiplier)}</span>
              {canCashOut && (
                <span className="text-[var(--accent-primary)]">+{formatCredits(profit)}</span>
              )}
            </motion.span>
          </div>

          <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 6).map((item) => (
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

        {/* Glowing Temple Difficulty Selector (Easy | Medium | Hard | Expert) + Climbing Streak Meter */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-black/45 px-2.5 py-2">
          <div
            role="group"
            aria-label="Tower difficulty presets"
            className="grid flex-1 grid-cols-4 gap-1 sm:max-w-[340px]"
          >
            {CORE_MODES.map((key) => {
              const m = MODES[key]
              const isSel = mode === key
              return (
                <button
                  key={`stage-mode-${key}`}
                  type="button"
                  disabled={inRound}
                  aria-pressed={isSel}
                  onClick={() => handleModeChange(key)}
                  className={`rounded-lg border px-1.5 py-1 text-[10.5px] font-black transition disabled:cursor-not-allowed disabled:opacity-45 ${
                    isSel
                      ? `${m.badgeClass} shadow-[0_0_14px_rgba(255,206,0,0.22)]`
                      : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-amber-300/40 hover:text-white'
                  }`}
                >
                  {m.shortLabel}
                </button>
              )
            })}
          </div>

          <div
            data-tower-streak-meter="true"
            aria-label={`Climbing streak ${climbStreak}, current floor ${activeFloor} of ${TOTAL_FLOORS}`}
            className="flex flex-wrap items-center gap-1.5 text-[10px] font-black uppercase tracking-wider tabular-nums"
          >
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${
                climbStreak >= 2
                  ? 'border-amber-300/80 bg-amber-400/22 text-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.35)]'
                  : 'border-white/12 bg-white/[0.05] text-slate-300'
              }`}
            >
              <Flame className={`h-3 w-3 ${climbStreak >= 2 ? 'text-amber-300' : 'text-slate-400'}`} />
              <span>Win Streak {climbStreak}</span>
            </span>
            {bestClimbStreak > 0 && (
              <span className="hidden items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/12 px-2 py-0.5 text-emerald-200 sm:inline-flex">
                <Trophy className="h-3 w-3 text-amber-300" />
                <span>Best {bestClimbStreak}</span>
              </span>
            )}
          </div>
        </div>

        {/* Live Altitude Progress Aura & Temple Torch Climbing Streak Meter */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/35 px-3 py-1.5">
          <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.16em]">
            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${altitudeAura.badgeClass}`}>
              <Sparkles className="h-3 w-3" />
              {altitudeAura.label}
            </span>
            <span className="text-slate-300 tabular-nums">
              Floor {activeFloor}/{TOTAL_FLOORS}
            </span>
          </div>
          <div className="flex min-w-[130px] flex-1 items-center gap-1.5 sm:max-w-[260px]">
            <div className="grid flex-1 grid-cols-9 gap-1" aria-hidden="true">
              {Array.from({ length: TOTAL_FLOORS }, (_, idx) => {
                const cleared = idx < activeFloor
                const current = inRound && idx === activeFloor
                return (
                  <span
                    key={`streak-pip-${idx}`}
                    className={`h-2 rounded-full transition-all duration-200 ${
                      cleared
                        ? 'bg-gradient-to-r from-[#00e701] to-amber-300 shadow-[0_0_8px_rgba(255,206,0,0.75)]'
                        : current
                          ? 'animate-pulse bg-amber-300/80'
                          : 'bg-white/10'
                    }`}
                  />
                )
              })}
            </div>
            <span className="text-[10px] font-black tabular-nums text-slate-200">{ascentPct}%</span>
          </div>
        </div>

        {/* Golden Crown Summit Marker */}
        <div
          className={`relative z-10 flex items-center justify-between rounded-xl border px-3.5 py-2 transition ${
            activeFloor >= TOTAL_FLOORS
              ? 'border-amber-300 bg-amber-400/25 shadow-[0_0_28px_rgba(251,191,36,0.5)]'
              : 'border-amber-400/35 bg-black/35'
          }`}
        >
          <div className="flex items-center gap-2">
            <Crown
              className={`h-5 w-5 ${
                activeFloor >= TOTAL_FLOORS
                  ? reducedMotion
                    ? 'text-amber-300'
                    : 'animate-bounce text-amber-300'
                  : 'text-amber-400'
              }`}
            />
            <span className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-200">
              Summit Crown · Floor {TOTAL_FLOORS}
            </span>
          </div>
          <span className="rounded-full border border-amber-400/50 bg-amber-400/15 px-2.5 py-0.5 text-xs font-black text-amber-300 tabular-nums">
            {formatMultiplier(summitMultiplier)}
          </span>
        </div>

        {/* Main Tower Body + Edge Multiplier Ascent Ladder */}
        <div className="relative z-10 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_92px]">
          <div className="relative">
            {/* Glowing Temple-Floor Climber Board (Zero Flat SVG — Painted Relics + Animated Trap-Door Shatter) */}
            <div
              className="relative w-full overflow-hidden rounded-2xl border border-[#f59e0b]/35 bg-[linear-gradient(180deg,#1a121f_0%,#0f1924_48%,#140e12_100%)] p-3 shadow-[0_22px_54px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,206,0,0.24)] sm:p-4"
              aria-label="Temple Tower climb board"
            >
              {/* Warm Torchlight & Gold Parallax Temple Glow rising with activeFloor */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 transition-all duration-500"
                style={{
                  background: `radial-gradient(ellipse 85% 44% at 50% ${Math.round(92 - (activeFloor / TOTAL_FLOORS) * 76)}%, rgba(245,158,11,0.26), rgba(237,65,99,0.08) 48%, transparent 80%)`,
                }}
              />
              <PixiGridBackdrop ref={towerBackdropRef} className="pointer-events-none opacity-80" intensity={1.15} />

              <div className="relative z-10 flex flex-col gap-2">
                {boardFloors
                  .map((floor, index) => ({ floor, index }))
                  .reverse()
                  .map(({ floor, index }) => {
                    const status = floor.status ?? 'locked'
                    const isActive = inRound && status === 'active' && index === activeFloor
                    const isCleared = status === 'safe'
                    const isDanger = status === 'danger'
                    const tileStates: readonly TowerTileState[] = floor.tiles ?? []
                    const cols = tileStates.length

                    return (
                      <div
                        key={`temple-floor-${index}`}
                        className={`grid grid-cols-[76px_1fr] items-center gap-2 rounded-xl border px-2 py-1.5 transition-all sm:grid-cols-[92px_1fr] sm:gap-2.5 sm:px-2.5 ${
                          isActive
                            ? 'border-[#ffce00] bg-gradient-to-r from-[#ffce00]/16 via-[#ffce00]/10 to-amber-500/12 shadow-[0_0_26px_rgba(255,206,0,0.32),inset_0_1px_0_rgba(254,243,199,0.3)]'
                            : isCleared
                              ? 'border-[#00e701]/45 bg-[#00e701]/[0.07]'
                              : isDanger
                                ? 'border-[#ed4163]/60 bg-[#ed4163]/[0.1]'
                                : 'border-amber-200/[0.08] bg-[#0b131b]/80'
                        }`}
                      >
                        <div className="flex flex-col items-start justify-center pl-0.5">
                          <span
                            className={`text-[9px] font-bold uppercase tracking-[0.16em] ${
                              isActive
                                ? 'text-[#ffce00]'
                                : isCleared
                                  ? 'text-[#00e701]'
                                  : isDanger
                                    ? 'text-[#ff8fa3]'
                                    : 'text-slate-500'
                            }`}
                          >
                            {floor.label ?? `F${index + 1}`}
                          </span>
                          <span
                            className={`mt-0.5 inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-black tabular-nums ${
                              isActive
                                ? 'border-[#ffce00]/75 bg-[#ffce00]/22 text-[#fef08a]'
                                : isCleared
                                  ? 'border-[#00e701]/45 bg-[#00e701]/15 text-[#00e701]'
                                  : isDanger
                                    ? 'border-[#ed4163]/50 bg-[#ed4163]/15 text-[#ff8fa3]'
                                    : 'border-white/10 bg-black/35 text-slate-300'
                            }`}
                          >
                            {(floor.multiplier ?? 1) >= 1000
                              ? `${((floor.multiplier ?? 1) / 1000).toFixed(1)}k×`
                              : `${(floor.multiplier ?? 1).toFixed(2)}×`}
                          </span>
                        </div>

                        <div
                          className="grid gap-2"
                          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
                        >
                          {tileStates.map((tileState, tileIndex) => {
                            const isSafe = tileState === 'safe'
                            const isBoom = tileState === 'danger'
                            const isMissedSafe = tileState === 'missed-safe'
                            const isMissedDanger = tileState === 'missed-danger'
                            const clickable = isActive && !floor.disabled && tileState === 'hidden'

                            return (
                              <motion.button
                                key={tileIndex}
                                type="button"
                                disabled={!clickable}
                                onClick={() => {
                                  if (clickable) onTileClick(index, tileIndex)
                                }}
                                initial={false}
                                animate={
                                  reducedMotion
                                    ? { scale: 1 }
                                    : isSafe
                                      ? { scale: [0.82, 1.12, 1], rotateY: [70, -8, 0] }
                                      : isBoom
                                        ? { scale: [1.14, 0.9, 1.04, 1] }
                                        : { scale: 1, rotateY: 0 }
                                }
                                transition={{ duration: turboMode ? 0.1 : 0.28 }}
                                aria-label={`${floor.label ?? `Floor ${index + 1}`} tile ${tileIndex + 1}`}
                                className={`group relative flex h-11 items-center justify-center overflow-visible rounded-xl border transition-all duration-150 sm:h-12 ${
                                  isSafe
                                    ? 'border-[#ffce00]/85 bg-[radial-gradient(circle_at_50%_40%,rgba(255,206,0,0.42),rgba(18,32,26,0.96))] shadow-[0_0_24px_rgba(255,206,0,0.42)]'
                                    : isBoom
                                      ? 'border-[#ed4163] bg-[radial-gradient(circle_at_50%_45%,rgba(237,65,99,0.58),rgba(42,10,19,0.98))] shadow-[0_0_26px_rgba(237,65,99,0.6)]'
                                      : isMissedSafe
                                        ? 'border-[#ffce00]/22 bg-[#1a1f24]/65 opacity-60'
                                        : isMissedDanger
                                          ? 'border-[#ed4163]/28 bg-[#241319]/65 opacity-65'
                                          : clickable
                                            ? 'cursor-pointer border-[#ffce00]/70 bg-[linear-gradient(180deg,#3b4552_0%,#252f3d_65%,#19212c_100%)] shadow-[0_4px_0_#10161e,0_0_16px_rgba(255,206,0,0.16),inset_0_1px_0_rgba(254,243,199,0.34)] hover:-translate-y-0.5 hover:border-[#fef08a] hover:brightness-110 active:translate-y-[2px] active:shadow-[0_2px_0_#10161e]'
                                            : 'border-amber-200/[0.08] bg-[linear-gradient(180deg,#25323e_0%,#19232c_70%,#121a22_100%)] shadow-[0_3px_0_#0d141b,inset_0_1px_0_rgba(255,255,255,0.06)] opacity-80'
                                }`}
                              >
                                {tileState === 'hidden' && (
                                  <>
                                    <span
                                      aria-hidden="true"
                                      className={`pointer-events-none absolute inset-x-2 top-1 h-[2px] rounded-full ${
                                        clickable ? 'bg-[#ffce00]/45' : 'bg-white/10'
                                      }`}
                                    />
                                    <span
                                      aria-hidden="true"
                                      className={`pointer-events-none h-2.5 w-2.5 rotate-45 rounded-[2px] transition-transform duration-150 ${
                                        clickable
                                          ? 'animate-pulse bg-[#ffce00] shadow-[0_0_12px_rgba(255,206,0,0.95)] group-hover:scale-125'
                                          : 'bg-slate-500/45'
                                      }`}
                                    />
                                  </>
                                )}

                                {(isSafe || isMissedSafe) && (
                                  <TempleGoldRelicSprite dimmed={isMissedSafe} reducedMotion={reducedMotion} />
                                )}
                                {(isBoom || isMissedDanger) && (
                                  <TempleTrapShatterTile
                                    detonated={isBoom}
                                    dimmed={isMissedDanger}
                                    reducedMotion={reducedMotion}
                                  />
                                )}
                              </motion.button>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
              </div>
            </div>

            {/* Sparkling Safe-Tile Climb Burst Overlay */}
            <AnimatePresence>
              {climbBurst && !collapsed && (
                (() => {
                  const visualRow = TOTAL_FLOORS - 1 - climbBurst.floorIndex
                  const yPct = ((visualRow + 0.5) / TOTAL_FLOORS) * 100
                  const xPct = 22 + ((climbBurst.tileIndex + 0.5) / Math.max(1, climbBurst.cols)) * 74
                  return (
                    <motion.div
                      key={`tower-climb-burst-${climbBurst.seq}`}
                      aria-hidden="true"
                      initial={{ opacity: 1 }}
                      animate={{ opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: turboMode ? 0.24 : 0.56, ease: 'easeOut' }}
                      style={{ left: `${xPct}%`, top: `${yPct}%` }}
                      className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
                    >
                      {!reducedMotion && (
                        <>
                          <motion.span
                            initial={{ scale: 0.25, opacity: 0.95 }}
                            animate={{ scale: 2.3, opacity: 0 }}
                            transition={{ duration: turboMode ? 0.22 : 0.48, ease: 'easeOut' }}
                            className="absolute left-1/2 top-1/2 h-14 w-14 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-300 shadow-[0_0_24px_rgba(255,206,0,0.85)]"
                          />
                          {CLIMB_BURST_RAYS.map((ray) => {
                            const rad = (ray.angle * Math.PI) / 180
                            const tx = Math.cos(rad) * ray.dist
                            const ty = Math.sin(rad) * ray.dist
                            return (
                              <motion.span
                                key={ray.angle}
                                initial={{ x: 0, y: 0, scale: 1.2, opacity: 1, rotate: 45 }}
                                animate={{ x: tx, y: ty, scale: 0.15, opacity: 0, rotate: 135 }}
                                transition={{ duration: turboMode ? 0.2 : 0.48, ease: 'easeOut' }}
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
                        </>
                      )}
                      <motion.span
                        initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0.98, y: 4, scale: 0.85 }}
                        animate={reducedMotion ? { opacity: 0, y: 0 } : { opacity: 0, y: -28, scale: 1.06 }}
                        transition={{ duration: turboMode ? 0.24 : 0.54, ease: 'easeOut' }}
                        className="inline-flex whitespace-nowrap rounded-full border border-amber-300/80 bg-[#1a1506]/92 px-2.5 py-0.5 text-[11px] font-black tabular-nums text-amber-200 shadow-[0_0_18px_rgba(255,206,0,0.5)]"
                      >
                        F{climbBurst.floorIndex + 1} · {formatMultiplier(climbBurst.multiplier)}
                      </motion.span>
                    </motion.div>
                  )
                })()
              )}
            </AnimatePresence>

            {/* Dramatic Hazard Trap Recoil Shockwave & Flash Overlay */}
            <AnimatePresence>
              {collapsed && (
                <motion.div
                  key={`tower-trap-overlay-${collapseCount}`}
                  initial={{ opacity: reducedMotion ? 0.65 : 0.92 }}
                  animate={{ opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reducedMotion ? 0.3 : 0.68, ease: 'easeOut' }}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden rounded-2xl border-2 border-rose-500 bg-[radial-gradient(circle_at_center,rgba(244,63,94,0.28),rgba(136,19,55,0.46)_85%)]"
                >
                  {trapImpact && !reducedMotion && (
                    (() => {
                      const visualRow = TOTAL_FLOORS - 1 - trapImpact.floorIndex
                      const yPct = ((visualRow + 0.5) / TOTAL_FLOORS) * 100
                      const xPct = 22 + ((trapImpact.tileIndex + 0.5) / Math.max(1, trapImpact.cols)) * 74
                      return (
                        <>
                          <motion.span
                            initial={{ scale: 0.15, opacity: 1 }}
                            animate={{ scale: 3.4, opacity: 0 }}
                            transition={{ duration: 0.6, ease: 'easeOut' }}
                            style={{ left: `${xPct}%`, top: `${yPct}%` }}
                            className="absolute h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-[4px] border-rose-400 shadow-[0_0_32px_rgba(244,63,94,0.95)]"
                          />
                          <motion.span
                            initial={{ scale: 0.1, opacity: 0.85 }}
                            animate={{ scale: 4.1, opacity: 0 }}
                            transition={{ duration: 0.68, delay: 0.06, ease: 'easeOut' }}
                            style={{ left: `${xPct}%`, top: `${yPct}%` }}
                            className="absolute h-20 w-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-300/80"
                          />
                        </>
                      )
                    })()
                  )}
                  <span className="relative z-10 inline-flex items-center gap-2 rounded-xl border border-rose-400 bg-rose-950/94 px-4 py-2 text-xs font-black uppercase tracking-[0.2em] text-rose-100 shadow-2xl">
                    <ShieldAlert className="h-4 w-4 text-rose-400" />
                    Trap Triggered{trapImpact ? ` · Floor ${trapImpact.floorIndex + 1}` : ''}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Floating Win Modal */}
            <AnimatePresence>
              {winBanner && !inRound && (
                <motion.button
                  type="button"
                  initial={{ opacity: 0, scale: 0.86 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={{ duration: 0.2 }}
                  onClick={() => setWinBanner(null)}
                  className="absolute left-1/2 top-1/2 z-30 flex min-w-[210px] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[var(--bg-panel)]/95 px-6 py-4 text-center shadow-[0_18px_48px_rgba(0,0,0,0.75),0_0_30px_rgba(0,231,1,0.34)] backdrop-blur-sm"
                >
                  <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                    {formatMultiplier(winBanner.multiplier)}
                  </span>
                  <span className="my-2 h-px w-14 bg-[var(--border)]" aria-hidden="true" />
                  <span className="text-sm font-extrabold tabular-nums text-[var(--text-primary)]">
                    +{formatCredits(winBanner.profit)}
                  </span>
                  <span className="mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                    Return {formatCredits(winBanner.payout)}
                  </span>
                </motion.button>
              )}
            </AnimatePresence>
          </div>

          {/* Live Floor Multiplier Ladder along the right edge */}
          <div className="hidden flex-col justify-between rounded-2xl border border-white/10 bg-black/40 p-2 sm:flex">
            <div className="mb-1 text-center text-[9px] font-black uppercase tracking-[0.18em] text-slate-400">
              Ascent
            </div>
            <div className="flex flex-1 flex-col-reverse justify-between gap-1">
              {effectiveMultipliers.map((mult, idx) => {
                const isCurrent = inRound && idx === activeFloor
                const isReached = idx < activeFloor
                return (
                  <div
                    key={idx}
                    className={`flex items-center justify-between rounded-lg border px-1.5 py-1 text-[10px] font-black tabular-nums transition ${
                      isCurrent
                        ? config.badgeClass
                        : isReached
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/5 bg-white/[0.03] text-slate-500'
                    }`}
                  >
                    <span>F{idx + 1}</span>
                    <span>{mult >= 1000 ? `${(mult / 1000).toFixed(1)}k×` : `${mult.toFixed(1)}×`}</span>
                  </div>
                )
              })}
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <motion.div
                className="h-full rounded-full"
                style={{ backgroundColor: config.accentHex }}
                animate={{ width: `${ascentPct}%` }}
                transition={{ duration: 0.25 }}
              />
            </div>
          </div>
        </div>
      </motion.div>

      {/* Sticky Mobile Thumb Action Bar (< md): Difficulty + Climb / Collect CTA */}
      <div
        data-mobile-thumb-bar="tower-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {canCashOut ? (
          <button
            type="button"
            onClick={cashOut}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-[#00e701] via-[#22c55e] to-[#facc15] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#041407] shadow-[0_0_24px_rgba(0,231,1,0.4)] active:scale-[0.98]"
          >
            <span className="inline-flex items-center gap-1.5">
              <Coins className="h-4 w-4 shrink-0" />
              Collect · {formatMultiplier(multiplier)}
            </span>
            <span className="rounded-lg bg-black/20 px-2 py-0.5 tabular-nums">
              {formatCredits(round2(roundStake * multiplier))}
            </span>
          </button>
        ) : inRound ? (
          <div className="flex min-h-[44px] items-center justify-between rounded-xl border border-amber-400/40 bg-amber-400/12 px-3.5 py-2 text-xs font-extrabold text-amber-200">
            <span>Tap a tile on Floor {activeFloor + 1}</span>
            <span className="tabular-nums text-[var(--accent-primary)]">Next {formatMultiplier(nextMultiplier)}</span>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-1">
              {CORE_MODES.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleModeChange(key)}
                  className={`min-h-[34px] rounded-xl border px-1.5 py-1 text-[11px] font-black transition active:scale-[0.97] ${
                    mode === key
                      ? MODES[key].badgeClass
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {MODES[key].shortLabel}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => { startRound(strategyStake) }}
              className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Crown className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Climb {config.shortLabel} · {formatCredits(strategyStake)}
              </span>
            </button>
          </>
        )}
      </div>

      <AutoStrategyPanel
        game="tower"
        currentStake={strategyStake}
        onApplyStake={handleApplyStrategyStake}
        lastOutcome={lastOutcome}
        onTriggerRound={triggerStrategyRound}
        isBusy={inRound}
        onStopAuto={handleStopStrategyAuto}
        autoRunHint="Auto-Run sweeps Floor 1; manual climbs also update stake & P&L"
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="tower"
        gameTitle="Tower"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
