import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { PixiPrizeWheel, type PrizeWheelSegment } from '../../engines/wheel'
import { nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  type OddsMode,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

export type Risk = 'Low' | 'Medium' | 'High'
export type SegmentCount = 10 | 20 | 30 | 40 | 50
type Round = { stake: number; index: number; receiptRoll: number; nonce: number }

const SEGMENT_COUNTS: readonly SegmentCount[] = [10, 20, 30, 40, 50]

export const RISK_TABLE: Record<Risk, readonly number[]> = {
  Low: [0, 1.2, 1.2, 1.2, 1.2, 0, 1.2, 1.2, 1.2, 1.2],
  Medium: [0, 1.5, 0, 1.5, 0, 2, 0, 1.5, 0, 3.1],
  High: [0, 0, 0, 0, 0, 0, 0, 0, 0, 9.6],
}

function segmentColorFor(mult: number): string {
  if (mult <= 0) return '#3b4e5c'
  if (mult < 1.5) return '#00e701'
  if (mult < 2) return '#1475e1'
  if (mult < 3) return '#ffce00'
  if (mult < 9) return '#a855f7'
  return '#ed4163'
}

export function makeSegments(count: SegmentCount, risk: Risk, oddsMode: OddsMode = 'strict'): PrizeWheelSegment[] {
  if (risk === 'High') {
    const baseHighMult = round2(count * 0.96)
    const highMult = oddsPayoutMultiplier(baseHighMult, 0.96, oddsMode)
    return Array.from({ length: count }, (_, idx) => {
      const value = idx === 0 ? highMult : 0
      return {
        label: `${value}×`,
        value,
        color: segmentColorFor(value),
      }
    })
  }
  const base = RISK_TABLE[risk]
  return Array.from({ length: count }, (_, idx) => {
    const rawTier = base[idx % base.length]
    const tier = rawTier > 0 ? oddsPayoutMultiplier(rawTier, 0.96, oddsMode) : 0
    return {
      label: `${tier}×`,
      value: tier,
      color: segmentColorFor(tier),
    }
  })
}

function resultId() {
  return `wheel-${Date.now().toString(36)}-${Math.trunc(performance.now())}`
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

const BEZEL_STUDS = Array.from({ length: 12 }, (_, idx) => idx * 30)

export function WheelGame() {
  const [risk, setRisk] = useState<Risk>('Medium')
  const [segmentCount, setSegmentCount] = useState<SegmentCount>(20)
  const [selectedIndex, setSelectedIndex] = useState<number | undefined>()
  const [spinning, setSpinning] = useState(false)
  const [lastReturn, setLastReturn] = useState<number | null>(null)
  const [lastMultiplier, setLastMultiplier] = useState<number | null>(null)
  const [shockwaveKey, setShockwaveKey] = useState(0)
  const [shockwaveColor, setShockwaveColor] = useState('#00e701')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const roundRef = useRef<Round | null>(null)
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(96, oddsMode)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const segments = useMemo(() => makeSegments(segmentCount, risk, oddsMode), [segmentCount, risk, oddsMode])

  const legendEntries = useMemo(() => {
    const counts = new Map<number, number>()
    for (const seg of segments) {
      const m = Number(seg.value) || 0
      counts.set(m, (counts.get(m) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([mult, count]) => ({
        mult,
        count,
        chancePct: round2((count / segments.length) * 100),
        color: segmentColorFor(mult),
      }))
  }, [segments])

  const topMultiplier = useMemo(() => Math.max(...legendEntries.map((e) => e.mult)), [legendEntries])

  const startSpin = useCallback(
    (stake: number) => {
      if (spinning) return false
      if (!placeStake(stake, 'wheel')) return false
      setBigWin(null)
      lastStakeRef.current = stake
      const receipt = nextRoll('wheel')
      const index = Math.min(segments.length - 1, Math.floor(receipt.roll * segments.length))
      roundRef.current = { stake, index, receiptRoll: receipt.roll, nonce: receipt.nonce }
      setSelectedIndex(index)
      setLastReturn(null)
      setSpinning(true)
      playSound('click')
      triggerHaptic('spinKick')
      return true
    },
    [placeStake, segments.length, spinning],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      startSpin(stake)
    },
    [startSpin],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('wheel', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startSpin(stake)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startSpin])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake('wheel', lastStakeRef.current))
  }, Boolean(bigWin) || !spinning)

  const handleComplete = (segment: PrizeWheelSegment, index: number) => {
    const round = roundRef.current
    if (!round) return
    const multiplier = Number(segment.value) || 0
    const payout = round2(Math.max(0, round.stake * multiplier))
    const net = round2(payout - round.stake)
    creditReturn(payout, 'wheel', { multiplier, segment: index, nonce: round.nonce })
    playSound('slotWheelLand')
    setShockwaveColor(segmentColorFor(multiplier))
    setShockwaveKey((k) => k + 1)

    if (payout > 0) {
      if (multiplier >= getBigWinThreshold('wheel')) {
        setBigWin({ amount: payout, multiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else {
        playSound('win')
        triggerHaptic('win')
      }
    } else {
      playSound('lose')
    }
    const result: BetResult = {
      id: resultId(),
      game: 'wheel',
      stake: round.stake,
      payout,
      net,
      multiplier,
      won: payout > 0,
      nonce: round.nonce,
      roll: round.receiptRoll,
      createdAt: Date.now(),
      meta: { risk, segments: segments.length },
    }
    setResults((current) => [result, ...current].slice(0, 14))
    setLastReturn(payout)
    setLastMultiplier(multiplier)
    setSpinning(false)
    roundRef.current = null

    const resolver = autoResolveRef.current
    if (resolver) {
      autoResolveRef.current = null
      resolver({ profit: net, won: payout >= round.stake })
    }
  }

  return (
    <GameWorkspace
      game="wheel"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={topMultiplier}
      results={results}
      activeRound={spinning}
      betDockChildren={
        <div className="space-y-3">
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Risk</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(['Low', 'Medium', 'High'] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setRisk(value)
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                    risk === value
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-40`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Segments</span>
            <div className="grid grid-cols-5 gap-1">
              {SEGMENT_COUNTS.map((value) => (
                <button
                  type="button"
                  key={value}
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setSegmentCount(value)
                  }}
                  className={`rounded-lg border px-1 py-2 text-xs font-extrabold tabular-nums transition ${
                    segmentCount === value
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-40`}
                >
                  {value}
                </button>
              ))}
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
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {/* Live Recent-Multiplier History Ribbon */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-500/30 bg-[#0d1924]/90 px-3.5 py-2 shadow-inner">
          <div className="inline-flex items-center gap-2 text-xs">
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            <span className="font-semibold text-[var(--text-muted)]">Last Return</span>
            <strong className="font-black text-[var(--accent-primary)] tabular-nums">
              {lastReturn == null ? '—' : `${lastReturn.toFixed(2)} GC`}
            </strong>
          </div>

          <div
            aria-label="Recent wheel multipliers"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto"
          >
            {results.length === 0 ? (
              <span className="text-[11px] font-semibold text-slate-500">Spin to log multiplier history</span>
            ) : (
              results.slice(0, 10).map((item) => {
                const segColor = segmentColorFor(item.multiplier)
                return (
                  <span
                    key={item.id}
                    style={{
                      borderColor: `${segColor}99`,
                      backgroundColor: item.won ? `${segColor}26` : 'rgba(15,23,42,0.75)',
                      color: item.won ? '#ffffff' : '#94a3b8',
                    }}
                    className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums"
                  >
                    {item.multiplier.toFixed(2)}×
                  </span>
                )
              })
            )}
          </div>
        </div>

        {/* Center Metallic-Bezel Wheel Stage with Brass Pointer Glow & Shockwave Ring */}
        <div className="relative flex min-h-[420px] items-center justify-center overflow-hidden rounded-2xl border border-slate-400/30 bg-[radial-gradient(circle_at_center,rgba(251,191,36,0.08),transparent_56%),linear-gradient(180deg,#122230_0%,#09131c_100%)] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_22px_50px_rgba(0,0,0,0.55)]">
          {/* High-Contrast Metallic Outer Bezel Ring */}
          <div className="relative flex items-center justify-center rounded-full border-[5px] border-slate-400/60 bg-[conic-gradient(from_0deg,#334155,#94a3b8,#1e293b,#cbd5e1,#334155)] p-2.5 shadow-[0_0_45px_rgba(0,0,0,0.75),inset_0_2px_6px_rgba(255,255,255,0.4)]">
            {/* Cardinal Metallic Bezel LED Studs */}
            {BEZEL_STUDS.map((deg) => (
              <span
                key={deg}
                aria-hidden="true"
                style={{
                  transform: `rotate(${deg}deg) translateY(-198px)`,
                }}
                className={`pointer-events-none absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity ${
                  spinning
                    ? 'animate-pulse bg-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.95)]'
                    : 'bg-slate-200/80 shadow-[0_0_6px_rgba(255,255,255,0.5)]'
                }`}
              />
            ))}

            {/* Crisp Brass Pointer Glow Crown at 12-o'clock */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-3.5 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center"
            >
              <span className="h-5 w-8 rounded-t-full border border-amber-200 bg-gradient-to-b from-amber-200 via-amber-400 to-amber-700 shadow-[0_0_22px_rgba(251,191,36,0.85)]" />
              <span className="h-2 w-2 -mt-1 rotate-45 bg-amber-300 shadow-[0_0_14px_rgba(251,191,36,0.9)]" />
            </div>

            {/* Landing Shockwave Ring */}
            <AnimatePresence>
              {shockwaveKey > 0 && !spinning && (
                <motion.div
                  key={shockwaveKey}
                  initial={{ scale: 0.72, opacity: 0.95 }}
                  animate={{ scale: 1.16, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.65, ease: 'easeOut' }}
                  aria-hidden="true"
                  style={{ borderColor: shockwaveColor, boxShadow: `0 0 36px ${shockwaveColor}` }}
                  className="pointer-events-none absolute inset-0 z-20 rounded-full border-4"
                />
              )}
            </AnimatePresence>

            <div className="rounded-full bg-[#09121a] p-1 shadow-[inset_0_0_24px_rgba(0,0,0,0.85)]">
              <PixiPrizeWheel
                segments={segments}
                selectedIndex={selectedIndex}
                spinning={spinning}
                turbo={turboMode}
                centerLabel={lastMultiplier !== null ? `${lastMultiplier.toFixed(2)}×` : `${topMultiplier.toFixed(2)}×`}
                onSpinStart={() => playSound('spin')}
                onComplete={handleComplete}
                size={380}
              />
            </div>
          </div>
        </div>

        {/* Color-Coded Bottom Multiplier Payout Legend Strip */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {legendEntries.map((entry) => {
            const isLanded = !spinning && lastMultiplier === entry.mult
            return (
              <div
                key={entry.mult}
                className={`relative overflow-hidden rounded-xl border bg-[var(--bg-panel)] px-3 py-2.5 text-center transition ${
                  isLanded ? 'scale-[1.03] ring-2 ring-white/80' : 'border-[var(--border)]'
                }`}
                style={isLanded ? { borderColor: entry.color, boxShadow: `0 0 22px ${entry.color}44` } : undefined}
              >
                <span className="block text-sm font-black text-white tabular-nums">
                  {entry.mult.toFixed(2)}×
                </span>
                <span className="block text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                  {entry.chancePct}% ({entry.count}/{segments.length})
                </span>
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-1.5"
                  style={{ backgroundColor: entry.color }}
                />
              </div>
            )
          })}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="wheel"
        gameTitle="Prize Wheel"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default WheelGame
