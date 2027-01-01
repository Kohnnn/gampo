import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { PixiPrizeWheel, type PrizeWheelSegment } from '../../engines/wheel'
import { nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

type Risk = 'Low' | 'Medium' | 'High'
type SegmentCount = 10 | 20 | 30 | 40 | 50
type Round = { stake: number; index: number; receiptRoll: number; nonce: number }

const SEGMENT_COUNTS: readonly SegmentCount[] = [10, 20, 30, 40, 50]

const RISK_TABLE: Record<Risk, readonly number[]> = {
  Low: [0, 1.2, 1.2, 1.2, 1.5, 1.2, 1.2, 1.5, 1.2, 1.5],
  Medium: [0, 1.5, 0, 1.5, 0, 2, 0, 1.5, 0, 3],
  High: [0, 0, 0, 0, 0, 0, 0, 0, 0, 9.9],
}

function stakeColorFor(mult: number): string {
  if (mult <= 0) return '#3b4e5c'
  if (mult < 1.5) return '#00e701'
  if (mult < 2) return '#1475e1'
  if (mult < 3) return '#ffce00'
  if (mult < 9) return '#a855f7'
  return '#ed4163'
}

function makeSegments(count: SegmentCount, risk: Risk): PrizeWheelSegment[] {
  if (risk === 'High') {
    const highMult = round2(count * 0.99)
    return Array.from({ length: count }, (_, idx) => {
      const value = idx === 0 ? highMult : 0
      return {
        label: `${value}×`,
        value,
        color: stakeColorFor(value),
      }
    })
  }
  const base = RISK_TABLE[risk]
  return Array.from({ length: count }, (_, idx) => {
    const tier = base[idx % base.length]
    return {
      label: `${tier}×`,
      value: tier,
      color: stakeColorFor(tier),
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

export function WheelGame() {
  const [risk, setRisk] = useState<Risk>('Medium')
  const [segmentCount, setSegmentCount] = useState<SegmentCount>(20)
  const [selectedIndex, setSelectedIndex] = useState<number | undefined>()
  const [spinning, setSpinning] = useState(false)
  const [lastReturn, setLastReturn] = useState<number | null>(null)
  const [lastMultiplier, setLastMultiplier] = useState<number | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const roundRef = useRef<Round | null>(null)
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const segments = useMemo(() => makeSegments(segmentCount, risk), [segmentCount, risk])

  // Unique color-coded bottom multiplier legend entries (Stake style)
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
        color: stakeColorFor(mult),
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

  const handleComplete = (segment: PrizeWheelSegment, index: number) => {
    const round = roundRef.current
    if (!round) return
    const multiplier = Number(segment.value) || 0
    const payout = round2(Math.max(0, round.stake * multiplier))
    const net = round2(payout - round.stake)
    creditReturn(payout, 'wheel', { multiplier, segment: index, nonce: round.nonce })
    if (payout > 0) {
      if (multiplier >= 5) {
        setBigWin({ amount: payout, multiplier })
        playSound('bigwin')
      } else {
        playSound('win')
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
    setResults((current) => [result, ...current].slice(0, 12))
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
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {/* Top Row: Last Return Badge + Recent Outcomes Pill Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-1.5 text-xs">
            <span className="font-semibold text-[var(--text-muted)]">Last Return</span>
            <strong className="font-black text-[var(--accent-primary)] tabular-nums">
              {lastReturn == null ? '—' : `${lastReturn.toFixed(2)} GC`}
            </strong>
          </div>

          <div
            aria-label="Recent wheel multipliers"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto"
          >
            {results.slice(0, 8).map((item) => (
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

        {/* Center Stake Wheel Stage */}
        <div className="flex min-h-[390px] items-center justify-center rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_center,var(--bg-stage-glow),transparent_58%),var(--bg-panel)] p-4">
          <PixiPrizeWheel
            segments={segments}
            selectedIndex={selectedIndex}
            spinning={spinning}
            turbo={turboMode}
            centerLabel={lastMultiplier !== null ? `${lastMultiplier.toFixed(2)}×` : `${topMultiplier.toFixed(2)}×`}
            onSpinStart={() => playSound('spin')}
            onComplete={handleComplete}
            size={390}
          />
        </div>

        {/* Stake Color-Coded Bottom Multiplier Payout Legend Strip */}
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
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default WheelGame
