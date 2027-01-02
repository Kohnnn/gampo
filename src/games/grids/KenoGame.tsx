import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flame, RotateCcw, Shuffle, Snowflake, Sparkles, X, Zap } from 'lucide-react'
import confetti from 'canvas-confetti'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, type OddsMode } from '../../core/oddsModeStore'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

export type KenoRisk = 'classic' | 'low' | 'medium' | 'high'

export const KENO_STRICT_RTP = 0.97
const KENO_MAX_MULTIPLIER = 1000

const RISK_OPTIONS: ReadonlyArray<{ id: KenoRisk; label: string }> = [
  { id: 'classic', label: 'Classic' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
]

const KENO_RISK_EXPONENT: Record<KenoRisk, number> = {
  low: 0.62,
  classic: 0.78,
  medium: 0.9,
  high: 1.05,
}

function combinations(n: number, k: number): number {
  if (k < 0 || k > n) return 0
  if (k === 0 || k === n) return 1
  const m = Math.min(k, n - k)
  let result = 1
  for (let i = 1; i <= m; i += 1) {
    result = (result * (n - i + 1)) / i
  }
  return result
}

export function hypergeometricProb(picked: number, hits: number): number {
  if (picked <= 0 || hits < 0 || hits > picked || hits > 10) return 0
  return (combinations(picked, hits) * combinations(40 - picked, 10 - hits)) / combinations(40, 10)
}

function kenoRiskFloor(risk: KenoRisk, picked: number): number {
  if (risk === 'low') return picked <= 6 ? 1 : 2
  if (risk === 'classic') return picked <= 4 ? 1 : picked <= 8 ? 2 : 3
  if (risk === 'medium') return picked <= 3 ? 1 : picked <= 7 ? 2 : 3
  return picked === 1 ? 1 : picked <= 4 ? 2 : picked <= 7 ? 3 : 4
}

/**
 * Exact hypergeometric cap-aware payout normalization so every (risk, picked)
 * table (1..10 picks across low | classic | medium | high) is strictly
 * monotonic in hits and delivers exact 97.0% Strict RTP.
 */
function buildKenoStrictTable(risk: KenoRisk, picked: number): readonly number[] {
  const probs = Array.from({ length: picked + 1 }, (_, hits) => hypergeometricProb(picked, hits))
  const floor = kenoRiskFloor(risk, picked)
  const tailProbs = Array<number>(picked + 1).fill(0)
  let tailAcc = 0
  for (let hits = picked; hits >= 0; hits -= 1) {
    tailAcc += probs[hits]
    tailProbs[hits] = tailAcc
  }

  const alpha = KENO_RISK_EXPONENT[risk]
  const weights = probs.map((_, hits) =>
    hits < floor || tailProbs[hits] <= 0 ? 0 : Math.pow(1 / tailProbs[hits], alpha),
  )

  const capped = new Set<number>()
  const raw = Array<number>(picked + 1).fill(0)
  for (let iter = 0; iter <= picked; iter += 1) {
    let cappedEv = 0
    let freeRawEv = 0
    for (let hits = floor; hits <= picked; hits += 1) {
      if (capped.has(hits)) {
        cappedEv += probs[hits] * KENO_MAX_MULTIPLIER
      } else {
        freeRawEv += probs[hits] * weights[hits]
      }
    }
    if (freeRawEv <= 0) break
    const scale = Math.max(0, (KENO_STRICT_RTP - cappedEv) / freeRawEv)
    let newlyCapped = false
    for (let hits = floor; hits <= picked; hits += 1) {
      if (capped.has(hits)) {
        raw[hits] = KENO_MAX_MULTIPLIER
        continue
      }
      const scaled = weights[hits] * scale
      if (scaled > KENO_MAX_MULTIPLIER) {
        capped.add(hits)
        raw[hits] = KENO_MAX_MULTIPLIER
        newlyCapped = true
      } else {
        raw[hits] = scaled
      }
    }
    if (!newlyCapped) break
  }

  return raw.map((val, hits) => (hits < floor ? 0 : round2(Math.min(KENO_MAX_MULTIPLIER, val))))
}

const KENO_STRICT_TABLES: Record<KenoRisk, ReadonlyArray<readonly number[]>> = {
  low: Array.from({ length: 11 }, (_, picked) => (picked === 0 ? [0] : buildKenoStrictTable('low', picked))),
  classic: Array.from({ length: 11 }, (_, picked) => (picked === 0 ? [0] : buildKenoStrictTable('classic', picked))),
  medium: Array.from({ length: 11 }, (_, picked) => (picked === 0 ? [0] : buildKenoStrictTable('medium', picked))),
  high: Array.from({ length: 11 }, (_, picked) => (picked === 0 ? [0] : buildKenoStrictTable('high', picked))),
}

export function payoutFor(risk: KenoRisk, picked: number, matches: number, oddsMode: OddsMode = 'strict'): number {
  if (picked <= 0 || picked > 10 || matches <= 0 || matches > picked) return 0
  const base = KENO_STRICT_TABLES[risk]?.[picked]?.[matches] ?? 0
  if (base <= 0) return 0
  return oddsPayoutMultiplier(base, KENO_STRICT_RTP, oddsMode)
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function KenoGemSprite({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'h-3.5 w-3.5' : 'h-8 w-8 sm:h-9 sm:w-9'
  return (
    <img
      src="/assets/games/originals/gem-emerald.webp"
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`${cls} shrink-0 object-contain drop-shadow-[0_0_12px_rgba(0,231,1,0.88)] select-none`}
    />
  )
}

export function KenoGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)

  const [selected, setSelected] = useState<number[]>([])
  const [risk, setRisk] = useState<KenoRisk>('classic')
  const [dockStake, setDockStake] = useState(10)
  const [winStreak, setWinStreak] = useState(0)
  const [inRound, setInRound] = useState(false)
  const [balls, setBalls] = useState<number[]>([])
  const [drawIndex, setDrawIndex] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [hoveredTier, setHoveredTier] = useState<number | null>(null)
  const [winBanner, setWinBanner] = useState<{ payout: number; multiplier: number; matches: number } | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [recentDraws, setRecentDraws] = useState<number[][]>([])

  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const activePicksRef = useRef<number[]>([])

  const drawn = useMemo(() => balls.slice(0, drawIndex), [balls, drawIndex])
  const drawnSet = useMemo(() => new Set(drawn), [drawn])
  const drawnOrderMap = useMemo(() => {
    const order = new Map<number, number>()
    drawn.forEach((num, index) => order.set(num, index))
    return order
  }, [drawn])
  const latestDrawnBall = drawIndex > 0 ? balls[drawIndex - 1] : null
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const matches = useMemo(
    () => selected.filter((num) => drawnSet.has(num)).length,
    [drawnSet, selected],
  )
  const liveMultiplier = matches > 0 ? payoutFor(risk, selected.length, matches, oddsMode) : 0

  // Hot / Cold Number Radar computed over rolling last 20 draws
  const radar = useMemo(() => {
    const counts = new Array<number>(41).fill(0)
    for (const draw of recentDraws) {
      for (const n of draw) {
        if (n >= 1 && n <= 40) counts[n] += 1
      }
    }
    const nums = Array.from({ length: 40 }, (_, i) => i + 1)
    if (recentDraws.length === 0) {
      return {
        hotList: [] as number[],
        coldList: [] as number[],
        hotSet: new Set<number>(),
        coldSet: new Set<number>(),
        counts,
      }
    }
    const sortedHot = [...nums].sort((a, b) => counts[b] - counts[a] || a - b)
    const hotList = sortedHot.filter((n) => counts[n] > 0).slice(0, 5)
    const hotSet = new Set(hotList)
    const sortedCold = [...nums]
      .filter((n) => !hotSet.has(n))
      .sort((a, b) => counts[a] - counts[b] || a - b)
    const coldList = sortedCold.slice(0, 5)
    return {
      hotList,
      coldList,
      hotSet,
      coldSet: new Set(coldList),
      counts,
    }
  }, [recentDraws])

  useEffect(() => {
    if (!inRound || drawIndex >= 10) return undefined
    const timer = window.setInterval(() => {
      setDrawIndex((current) => {
        const next = current + 1
        const nextBall = balls[next - 1]
        const picks = activePicksRef.current.length ? activePicksRef.current : selected
        const ballMatched = picks.includes(nextBall)
        playSound(ballMatched ? 'flip' : 'tick', { step: next })
        if (ballMatched && next < 10) {
          triggerHaptic('tap')
        }

        if (next >= 10) {
          const finalBalls = balls.slice(0, 10)
          const finalMatches = picks.filter((number) => finalBalls.includes(number)).length
          const finalMultiplier = payoutFor(risk, picks.length || 1, finalMatches, oddsMode)
          const payout = round2(roundStake * finalMultiplier)
          const net = round2(payout - roundStake)

          if (payout > 0) {
            creditReturn(payout, 'keno', { risk, picked: picks.length, matches: finalMatches })
            setWinBanner({ payout, multiplier: finalMultiplier, matches: finalMatches })
            if (finalMultiplier >= getBigWinThreshold('keno')) {
              setBigWin({ amount: payout, multiplier: finalMultiplier })
              playSound('bigwin')
              triggerHaptic('bigWin')
              if (!reducedMotion) {
                confetti({ particleCount: 70, spread: 65, origin: { y: 0.6 } })
              }
            } else {
              playSound('win')
              triggerHaptic('win')
            }
          } else {
            setWinBanner(null)
            playSound('lose')
          }

          const resultWon = payout >= roundStake && payout > 0
          setWinStreak((prev) => (resultWon ? prev + 1 : 0))
          const result: BetResult = {
            id: `keno-${Date.now()}-${results.length}`,
            game: 'keno',
            stake: roundStake,
            payout,
            net,
            multiplier: finalMultiplier,
            won: resultWon,
            createdAt: Date.now(),
            meta: { risk, picked: picks.length, matches: finalMatches },
          }
          setResults((currentResults) => [result, ...currentResults].slice(0, 12))
          setRecentDraws((prev) => [finalBalls, ...prev].slice(0, 20))
          setInRound(false)

          const resolver = autoResolveRef.current
          if (resolver) {
            autoResolveRef.current = null
            resolver({ profit: net, won: resultWon })
          }
        }
        return next
      })
    }, turboMode ? 40 : 145)
    return () => window.clearInterval(timer)
  }, [balls, creditReturn, drawIndex, inRound, oddsMode, reducedMotion, risk, roundStake, selected, results.length, turboMode])

  const toggleNumber = (num: number) => {
    if (inRound) return
    setBalls([])
    setDrawIndex(0)
    setWinBanner(null)
    setSelected((current) =>
      current.includes(num)
        ? current.filter((value) => value !== num)
        : current.length < 10
          ? [...current, num].sort((a, b) => a - b)
          : current,
    )
    playSound('click')
    triggerHaptic('tap')
  }

  const autoPick = useCallback(() => {
    if (inRound) return []
    const count = selected.length > 0 ? selected.length : 5
    const picks = shuffle(
      `keno:auto-pick:${Date.now()}`,
      Array.from({ length: 40 }, (_, index) => index + 1),
    )
      .slice(0, count)
      .sort((a, b) => a - b)
    setBalls([])
    setDrawIndex(0)
    setWinBanner(null)
    setSelected(picks)
    playSound('spin')
    triggerHaptic('tap')
    return picks
  }, [inRound, selected.length])

  const applyRadarPick = useCallback(
    (source: 'hot' | 'cold') => {
      if (inRound) return
      const pool = source === 'hot' ? radar.hotList : radar.coldList
      if (pool.length === 0) {
        autoPick()
        return
      }
      setBalls([])
      setDrawIndex(0)
      setWinBanner(null)
      setSelected([...pool].sort((a, b) => a - b))
      playSound('spin')
      triggerHaptic('tap')
    },
    [autoPick, inRound, radar.coldList, radar.hotList],
  )

  const clearTable = () => {
    if (inRound) return
    setSelected([])
    setBalls([])
    setDrawIndex(0)
    setWinBanner(null)
    playSound('click')
    triggerHaptic('tap')
  }

  const startRound = useCallback(
    (stake: number, allowAutoQuickPick = false) => {
      if (inRound) return false
      let picks = selected
      if (picks.length < 1) {
        if (!allowAutoQuickPick) return false
        picks = autoPick()
      }
      if (!placeStake(stake, 'keno')) return false
      lastStakeRef.current = stake
      setDockStake(stake)
      activePicksRef.current = picks
      setWinBanner(null)
      setRoundStake(stake)
      setBalls(shuffle(`keno:draw:${Date.now()}`, Array.from({ length: 40 }, (_, index) => index + 1)).slice(0, 10))
      setDrawIndex(0)
      setInRound(true)
      playSound('deal')
      triggerHaptic('spinKick')
      return true
    },
    [autoPick, inRound, placeStake, selected],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      startRound(stake, true)
    },
    [startRound],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('keno', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startRound(stake, true)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startRound])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake('keno', lastStakeRef.current))
  }, Boolean(bigWin) || !inRound)

  const payoutLadder = useMemo(() => {
    const count = selected.length
    if (count === 0) return []
    return Array.from({ length: count + 1 }, (_, hits) => ({
      hits,
      mult: payoutFor(risk, count, hits, oddsMode),
      probPct: hypergeometricProb(count, hits) * 100,
    }))
  }, [oddsMode, risk, selected.length])

  const expectedMultiplier =
    payoutLadder.length > 0
      ? Math.max(...payoutLadder.map((t) => t.mult), 1)
      : payoutFor(risk, 5, 5, oddsMode)

  const hitRatioPct = selected.length > 0 ? Math.min(100, Math.round((matches / selected.length) * 100)) : 0

  return (
    <GameWorkspace
      game="keno"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={inRound}
      expectedMultiplier={expectedMultiplier}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-3">
          {/* Risk Tier Selector */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">Risk Tier</span>
              <span className="font-bold text-[var(--text-muted)] tabular-nums">
                {selected.length}/10 Selected
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {RISK_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  disabled={inRound}
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setRisk(option.id)
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                    risk === option.id
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-45`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* Quick Auto-Pick & Clear Controls */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={inRound}
              onClick={() => autoPick()}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-2.5 text-xs font-extrabold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5 text-cyan-300" />
              Auto-Pick
            </button>
            <button
              type="button"
              disabled={inRound}
              onClick={clearTable}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-2.5 text-xs font-extrabold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear
            </button>
          </div>
        </div>
      }
    >
      {/* 40-Tile Neon Lottery Matrix Container */}
      <div className="relative mx-auto flex w-full max-w-[760px] flex-col gap-4 overflow-x-clip rounded-3xl border-2 border-cyan-400/35 bg-[radial-gradient(ellipse_at_50%_14%,rgba(139,92,246,0.2),rgba(11,22,34,0.97)_54%,#070e17_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(103,232,249,0.24)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-cyan-400 via-purple-400 to-[#00e701]"
        />
        {/* Top Row: Quick Controls (Auto-Pick / Clear / Risk) + Live Orb Telemetry (single non-wrapping row) */}
        <div className="flex h-8 flex-nowrap items-center justify-between gap-2 overflow-hidden">
          <div className="no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto text-xs">
            <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-cyan-400/35 bg-cyan-500/12 px-2.5 py-1 font-extrabold text-cyan-200 tabular-nums">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
              {inRound ? `Orb ${drawIndex}/10` : `${selected.length}/10 Picked`}
            </span>
            {winStreak >= 2 && (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300/70 bg-amber-400/20 px-2 py-1 text-[10px] font-black text-amber-200 tabular-nums">
                <Flame className="h-3 w-3 text-amber-300" />
                {winStreak}×
              </span>
            )}
            <span
              className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 font-black tabular-nums transition-opacity ${
                inRound || drawIndex > 0
                  ? 'border-[#00e701]/50 bg-[#00e701]/15 text-[#00e701] shadow-[0_0_16px_rgba(0,231,1,0.22)]'
                  : 'border-white/10 bg-white/[0.04] text-slate-400'
              }`}
            >
              {matches} Hit{matches === 1 ? '' : 's'} · {formatMultiplier(liveMultiplier)}
            </span>
            <button
              type="button"
              disabled={inRound}
              onClick={() => autoPick()}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-bold text-slate-200 transition hover:border-cyan-400/60 hover:text-white disabled:opacity-40"
            >
              <Shuffle className="h-3 w-3 text-cyan-300" />
              Auto-Pick
            </button>
            <button
              type="button"
              disabled={inRound}
              onClick={clearTable}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:border-rose-400/50 hover:text-white disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              Clear
            </button>
          </div>

          <div className="no-scrollbar hidden shrink-0 items-center gap-1.5 overflow-x-auto sm:flex">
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

        {/* Animated Laser Ball Draw Hopper Strip (preserves fixed h-10 class for 0px shift) */}
        <div
          data-keno-laser-hopper="true"
          className="flex h-10 items-center gap-2 rounded-xl border border-amber-400/20 relative overflow-hidden bg-[linear-gradient(90deg,rgba(6,24,38,0.92)_0%,rgba(12,18,34,0.92)_50%,rgba(22,16,38,0.92)_100%)] px-2.5"
        >
          {/* Animated Laser Scan Beam Sweep when drawing */}
          {inRound && !reducedMotion && (
            <motion.span
              aria-hidden="true"
              initial={{ x: '-30%' }}
              animate={{ x: '420%' }}
              transition={{ duration: turboMode ? 0.45 : 1.05, repeat: Infinity, ease: 'linear' }}
              className="pointer-events-none absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-transparent via-cyan-300/30 to-transparent"
            />
          )}
          <span className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-md border border-cyan-400/40 bg-cyan-500/15 px-1.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.14em] text-cyan-200">
            <Zap className={`h-3 w-3 text-amber-300 ${inRound && !reducedMotion ? 'animate-pulse' : ''}`} />
            Hopper
          </span>
          <div className="no-scrollbar relative z-10 flex flex-1 items-center gap-1.5 overflow-x-auto">
            {drawn.length === 0 ? (
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                Laser ball hopper ready · 10 orbs drawn per round
              </span>
            ) : (
              drawn.map((orbNum, orbIdx) => {
                const orbHit = selectedSet.has(orbNum)
                const isNewest = orbIdx === drawn.length - 1
                return (
                  <motion.span
                    key={`orb-${orbNum}-${orbIdx}`}
                    initial={reducedMotion ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.45, x: -8 }}
                    animate={{ opacity: 1, scale: isNewest && !reducedMotion ? [1.18, 1] : 1, x: 0 }}
                    transition={{ duration: reducedMotion ? 0 : turboMode ? 0.08 : 0.22 }}
                    className={`inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full border px-1.5 text-[11px] font-black tabular-nums ${
                      orbHit
                        ? 'border-amber-200 bg-[radial-gradient(circle_at_35%_30%,#dcfce7,#00e701_55%,#047857_100%)] text-[#042410] shadow-[0_0_14px_rgba(0,231,1,0.75)]'
                        : isNewest
                          ? 'border-cyan-200 bg-[radial-gradient(circle_at_35%_30%,#fef08a,#f59e0b_60%,#b45309_100%)] text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.65)]'
                          : 'border-cyan-400/35 bg-[radial-gradient(circle_at_35%_30%,#334155,#0f172a_78%)] text-slate-200'
                    }`}
                  >
                    {orbNum}
                  </motion.span>
                )
              })
            )}
          </div>
          <span className="relative z-10 hidden shrink-0 text-[10px] font-black tabular-nums text-amber-300/90 sm:inline">
            {drawn.length}/10
          </span>
        </div>

        {/* Hot / Cold Number Radar Strip (fixed compact height for 0px shift) */}
        <div
          data-keno-radar="true"
          aria-label="Hot and Cold Keno number radar"
          className="flex min-h-[34px] flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#081320]/85 px-2.5 py-1.5 text-[10.5px]"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 font-black uppercase tracking-wider text-orange-300">
              <Flame className="h-3 w-3 text-orange-400" />
              Hot
            </span>
            <div className="flex items-center gap-1 tabular-nums">
              {radar.hotList.length === 0 ? (
                <span className="text-[10px] font-semibold text-slate-500">Draw to track</span>
              ) : (
                radar.hotList.map((n) => (
                  <button
                    key={`hot-${n}`}
                    type="button"
                    disabled={inRound}
                    onClick={() => toggleNumber(n)}
                    title={`Number ${n} drawn ${radar.counts[n]}× recently`}
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-black transition ${
                      selectedSet.has(n)
                        ? 'border-orange-300 bg-orange-500/35 text-white'
                        : 'border-orange-400/35 bg-orange-500/12 text-orange-200 hover:bg-orange-500/25'
                    }`}
                  >
                    {n}
                  </button>
                ))
              )}
            </div>

            <span className="inline-flex items-center gap-1 font-black uppercase tracking-wider text-sky-300">
              <Snowflake className="h-3 w-3 text-sky-400" />
              Cold
            </span>
            <div className="flex items-center gap-1 tabular-nums">
              {radar.coldList.length === 0 ? (
                <span className="text-[10px] font-semibold text-slate-500">—</span>
              ) : (
                radar.coldList.map((n) => (
                  <button
                    key={`cold-${n}`}
                    type="button"
                    disabled={inRound}
                    onClick={() => toggleNumber(n)}
                    title={`Number ${n} drawn ${radar.counts[n]}× recently`}
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-black transition ${
                      selectedSet.has(n)
                        ? 'border-sky-300 bg-sky-500/35 text-white'
                        : 'border-sky-400/35 bg-sky-500/12 text-sky-200 hover:bg-sky-500/25'
                    }`}
                  >
                    {n}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={inRound || radar.hotList.length === 0}
              onClick={() => applyRadarPick('hot')}
              className="rounded-md border border-orange-400/40 bg-orange-500/15 px-2 py-0.5 text-[10px] font-black text-orange-200 transition hover:bg-orange-500/25 disabled:opacity-35"
            >
              Pick Hot
            </button>
            <button
              type="button"
              disabled={inRound || radar.coldList.length === 0}
              onClick={() => applyRadarPick('cold')}
              className="rounded-md border border-sky-400/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-black text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-35"
            >
              Pick Cold
            </button>
          </div>
        </div>

        {/* 5×8 (40-Tile) Neon Lottery Matrix with Cascading Orb-Draw Highlights */}
        <div className="relative">
          <div
            role="grid"
            aria-label="40-tile Keno board"
            className="grid grid-cols-8 gap-1.5 sm:gap-2.5"
          >
            {Array.from({ length: 40 }, (_, idx) => {
              const num = idx + 1
              const isSelected = selectedSet.has(num)
              const isDrawn = drawnSet.has(num)
              const revealOrder = drawnOrderMap.get(num)
              const isLatestOrb = latestDrawnBall === num
              const isHit = isSelected && isDrawn
              const isMiss = !isSelected && isDrawn
              const isHotNum = radar.hotSet.has(num)
              const isColdNum = radar.coldSet.has(num)
              const revealDelay = reducedMotion || turboMode ? 0 : Math.min(0.14, (revealOrder ?? 0) * 0.015)

              return (
                <motion.button
                  key={num}
                  type="button"
                  disabled={inRound}
                  onClick={() => toggleNumber(num)}
                  aria-label={`Keno tile ${num}${isHit ? ' hit' : isSelected ? ' selected' : isMiss ? ' missed' : ''}`}
                  aria-pressed={isSelected}
                  initial={false}
                  animate={
                    reducedMotion
                      ? { scale: 1 }
                      : isHit
                        ? { scale: [0.76, 1.16, 0.97, 1.03, 1] }
                        : isLatestOrb
                          ? { scale: [0.9, 1.08, 1] }
                          : { scale: 1 }
                  }
                  transition={{
                    duration: reducedMotion ? 0 : turboMode ? 0.09 : isHit ? 0.36 : 0.24,
                    delay: isHit ? 0 : revealDelay,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className={`relative flex aspect-square items-center justify-center overflow-hidden rounded-xl text-xs font-black tabular-nums transition-all duration-150 sm:text-base ${
                    isHit
                      ? 'border-2 border-amber-300 bg-[radial-gradient(circle_at_50%_46%,rgba(0,231,1,0.48),rgba(251,191,36,0.16)_46%,rgba(7,24,36,0.96)_78%)] text-white ring-2 ring-[#00e701] shadow-[0_0_28px_rgba(0,231,1,0.6),0_0_16px_rgba(251,191,36,0.55)]'
                      : isSelected
                        ? 'bg-gradient-to-b from-[#9333ea] to-[#6d28d9] text-white shadow-[0_4px_0_#4c1d95,0_0_18px_rgba(147,51,234,0.42)] hover:-translate-y-0.5 hover:brightness-110 active:translate-y-[2px]'
                        : isMiss
                          ? isLatestOrb
                            ? 'border border-amber-300/75 bg-[#1b1526]/95 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.42)]'
                            : 'border border-rose-500/40 bg-[#120d1b]/90 text-rose-400'
                          : 'border border-white/[0.06] bg-[#243847] text-[var(--text-primary)] shadow-[0_4px_0_#15232e] hover:-translate-y-0.5 hover:border-cyan-400/40 hover:bg-[#2d4557] active:translate-y-[2px]'
                  } disabled:cursor-default`}
                >
                  {/* Staggered golden reveal pulse flash on every drawn number */}
                  {isDrawn && !reducedMotion && (
                    <motion.span
                      key={`reveal-pulse-${num}-${revealOrder}`}
                      aria-hidden="true"
                      initial={{ opacity: 0.95, scale: 0.55 }}
                      animate={{ opacity: 0, scale: 1.45 }}
                      transition={{ duration: turboMode ? 0.16 : 0.48, delay: revealDelay, ease: 'easeOut' }}
                      className={`pointer-events-none absolute inset-0 rounded-xl border-2 ${
                        isHit
                          ? 'border-amber-300 shadow-[0_0_18px_rgba(251,191,36,0.85)]'
                          : 'border-amber-300/70'
                      }`}
                    />
                  )}

                  {/* Glowing hit-gem tile pop shimmer + breathing golden rim */}
                  {isHit && !reducedMotion && (
                    <>
                      <motion.span
                        aria-hidden="true"
                        initial={{ x: '-120%', opacity: 0.85 }}
                        animate={{ x: '160%', opacity: 0 }}
                        transition={{ duration: turboMode ? 0.2 : 0.55, ease: 'easeOut' }}
                        className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-amber-200/70 to-transparent"
                      />
                      <motion.span
                        aria-hidden="true"
                        initial={{ opacity: 0.9, scale: 0.75 }}
                        animate={{ opacity: [0.85, 0.22, 0.85], scale: [0.95, 1.06, 0.95] }}
                        transition={{ duration: 1.5, repeat: Infinity }}
                        className="pointer-events-none absolute inset-1 rounded-lg border border-amber-300/85"
                      />
                    </>
                  )}

                  {!isHit && !isMiss && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-1.5 top-1 h-[2px] rounded-full bg-white/12"
                    />
                  )}

                  {/* Subtle Hot / Cold Radar Flame & Ice Pips */}
                  {!isHit && (isHotNum || isColdNum) && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full ${
                        isHotNum
                          ? 'bg-orange-500/25 text-orange-300'
                          : 'bg-sky-500/25 text-sky-300'
                      }`}
                    >
                      {isHotNum ? (
                        <Flame className="h-2.5 w-2.5" />
                      ) : (
                        <Snowflake className="h-2.5 w-2.5" />
                      )}
                    </span>
                  )}

                  {isHit ? (
                    <motion.div
                      initial={reducedMotion ? false : { scale: 0.5, rotate: -14 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                      className="relative flex flex-col items-center justify-center"
                    >
                      <KenoGemSprite />
                      <span className="absolute text-[10px] font-black text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] sm:text-[11px]">
                        {num}
                      </span>
                    </motion.div>
                  ) : isMiss ? (
                    <div className="relative flex flex-col items-center justify-center">
                      <X className="h-4 w-4 opacity-75 sm:h-6 sm:w-6" strokeWidth={2.75} />
                      <span className="text-[9px] font-bold opacity-65 sm:text-[10px]">{num}</span>
                    </div>
                  ) : (
                    <span>{num}</span>
                  )}
                </motion.button>
              )
            })}
          </div>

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
                className="absolute left-1/2 top-1/2 z-30 flex min-w-[196px] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[var(--bg-panel)]/95 px-6 py-4 text-center shadow-[0_18px_48px_rgba(0,0,0,0.72),0_0_28px_rgba(0,231,1,0.34)] backdrop-blur-sm"
              >
                <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                  {formatMultiplier(winBanner.multiplier)}
                </span>
                <span className="my-2 h-px w-14 bg-[var(--border)]" aria-hidden="true" />
                <span className="text-sm font-extrabold tabular-nums text-[var(--text-primary)]">
                  {formatCredits(winBanner.payout)}
                </span>
                <span className="mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  {winBanner.matches} Gem Match{winBanner.matches === 1 ? '' : 'es'}
                </span>
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        {/* Dynamic Hit-Payout Heat Strip (fixed min-height so picking first tile causes 0px shift) */}
        <div className="relative flex min-h-[188px] flex-col justify-start rounded-xl border border-cyan-400/20 bg-[#0a1522]/95 p-3">
          {payoutLadder.length === 0 ? (
            <div className="py-2 text-center text-xs font-bold text-[var(--text-muted)]">
              Select 1 – 10 numbers (or tap Auto-Pick) to activate the Hit-Payout Heat Strip
            </div>
          ) : (
            <>
              <div className="mb-2 flex h-6 flex-nowrap items-center justify-between gap-2 overflow-hidden whitespace-nowrap text-[10px] font-extrabold uppercase tracking-[0.16em]">
                <span className="inline-flex min-w-0 shrink items-center gap-1.5 truncate text-amber-300">
                  <Flame className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                  <span className="truncate">Live Hit-Payout ({risk})</span>
                </span>
                <div className="flex shrink-0 flex-nowrap items-center gap-2">
                  <span
                    className={`hidden shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black tracking-wider tabular-nums sm:inline-flex ${
                      drawIndex > 0 && liveMultiplier > 0
                        ? 'border-amber-300 bg-gradient-to-r from-[#00e701]/25 to-amber-400/25 text-[#00e701] shadow-[0_0_16px_rgba(0,231,1,0.35)]'
                        : drawIndex > 0
                          ? 'border-cyan-400/40 bg-cyan-500/12 text-cyan-200'
                          : 'border-white/10 bg-white/[0.04] text-slate-400'
                    }`}
                  >
                    <span>{matches} HIT{matches === 1 ? '' : 'S'}</span>
                    <span>→</span>
                    <span className={drawIndex > 0 ? 'text-amber-200' : 'text-slate-400'}>
                      {formatMultiplier(liveMultiplier)}
                    </span>
                  </span>
                  <span className="shrink-0 text-emerald-300 tabular-nums">
                    Heat: {matches}/{selected.length} ({hitRatioPct}%)
                  </span>
                </div>
              </div>

              {/* Animated Heat Progress Bar */}
              <div className="mb-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <motion.div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-[#00e701] to-amber-300 shadow-[0_0_12px_rgba(0,231,1,0.65)]"
                  animate={{ width: `${drawIndex > 0 ? Math.max(4, hitRatioPct) : 0}%` }}
                  transition={{ duration: reducedMotion ? 0 : 0.2 }}
                />
              </div>

              {/* Probability Tooltip for Hovered / Focused Tier (fixed height so hover causes 0px shift) */}
              <div
                className={`mb-2 flex h-8 items-center justify-between gap-2 overflow-hidden rounded-lg border px-3 text-[11px] transition-colors ${
                  hoveredTier !== null && payoutLadder[hoveredTier]
                    ? 'border-cyan-400/30 bg-[var(--bg-canvas)]'
                    : 'border-white/10 bg-[var(--bg-canvas)]/60'
                }`}
              >
                {hoveredTier !== null && payoutLadder[hoveredTier] ? (
                  <>
                    <span className="truncate font-bold text-[var(--text-secondary)]">
                      {payoutLadder[hoveredTier].hits} Hits · Payout{' '}
                      <strong className="text-[var(--accent-primary)] tabular-nums">
                        {payoutLadder[hoveredTier].mult.toFixed(2)}×
                      </strong>
                    </span>
                    <span className="shrink-0 font-bold text-[var(--text-secondary)] tabular-nums">
                      Hit Chance:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {payoutLadder[hoveredTier].probPct < 0.01
                          ? '<0.01%'
                          : `${payoutLadder[hoveredTier].probPct.toFixed(2)}%`}
                      </strong>
                    </span>
                  </>
                ) : (
                  <span className="truncate text-[10.5px] font-semibold text-[var(--text-muted)]">
                    Hover or focus any hit tier for exact probability
                  </span>
                )}
              </div>

              {/* Top Multiplier Row + Bottom Hit-Count Row (mobile-safe horizontal scroll) */}
              <div className="no-scrollbar overflow-x-auto pb-0.5">
                <div
                  className="grid min-w-full gap-1.5"
                  style={{ gridTemplateColumns: `repeat(${payoutLadder.length}, minmax(48px, 1fr))` }}
                >
                  {payoutLadder.map((tier, idx) => {
                    const isCurrentHit = drawIndex > 0 && matches === tier.hits
                    const isPassedHit = drawIndex > 0 && tier.hits < matches
                    const isPaying = tier.mult > 0
                    return (
                      <motion.button
                        key={tier.hits}
                        type="button"
                        animate={isCurrentHit && !reducedMotion ? { scale: [1, 1.05, 1.03] } : { scale: 1 }}
                        transition={{ duration: 0.2 }}
                        onMouseEnter={() => setHoveredTier(idx)}
                        onMouseLeave={() => setHoveredTier(null)}
                        onFocus={() => setHoveredTier(idx)}
                        onBlur={() => setHoveredTier(null)}
                        title={`${tier.hits} hits: ${tier.mult.toFixed(2)}× (${tier.probPct.toFixed(3)}% chance)`}
                        className={`relative flex flex-col overflow-hidden rounded-lg border text-center transition ${
                          isCurrentHit
                            ? 'border-amber-300 bg-gradient-to-b from-[#00e701]/35 to-amber-400/25 ring-1 ring-[#00e701] shadow-[0_0_22px_rgba(0,231,1,0.5)]'
                            : isPassedHit
                              ? 'border-emerald-400/40 bg-emerald-500/12'
                              : hoveredTier === idx
                                ? 'border-cyan-400/60 bg-white/10'
                                : 'border-white/10 bg-[#122233]'
                        }`}
                      >
                        {isCurrentHit && (
                          <span className="w-full bg-amber-300 py-0.5 text-[8px] font-black tracking-[0.18em] text-[#051a05] uppercase">
                            LIVE
                          </span>
                        )}
                        <span
                          className={`w-full py-1.5 text-[11px] font-black tabular-nums ${
                            isCurrentHit
                              ? 'text-[#00e701]'
                              : isPaying
                                ? 'text-white'
                                : 'text-slate-500'
                          }`}
                        >
                          {tier.mult.toFixed(2)}×
                        </span>
                        <span
                          className={`flex w-full items-center justify-center gap-0.5 border-t border-white/10 py-1 text-[10px] font-extrabold tabular-nums ${
                            isCurrentHit
                              ? 'bg-[#00e701]/25 text-amber-200'
                              : 'bg-black/35 text-slate-300'
                          }`}
                        >
                          <span>{tier.hits}×</span>
                          <KenoGemSprite size="sm" />
                        </span>
                      </motion.button>
                    )
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Auto-Pick | Clear | Draw CTA */}
      <div
        data-mobile-thumb-bar="keno-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          disabled={inRound}
          onClick={() => autoPick()}
          aria-label="Auto-pick Keno numbers"
          className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 py-2 text-xs font-extrabold text-cyan-200 active:scale-[0.97] disabled:opacity-40"
        >
          <Shuffle className="h-3.5 w-3.5" />
          <span>Auto</span>
        </button>
        <button
          type="button"
          disabled={inRound || selected.length === 0}
          onClick={clearTable}
          aria-label="Clear Keno board"
          className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs font-extrabold text-[var(--text-secondary)] active:scale-[0.97] disabled:opacity-40"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={inRound}
          onClick={() => handlePlay(dockStake)}
          className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {inRound ? `Drawing ${drawIndex}/10` : `Draw (${selected.length || 5}) · ${formatCredits(dockStake)}`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="keno"
        gameTitle="Keno"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
