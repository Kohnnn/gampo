import { useCallback, useMemo, useRef, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiPrizeWheel, type PrizeWheelSegment } from '../../engines/wheel'
import { nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

type Risk = 'Low' | 'Medium' | 'High'
type Round = { stake: number; index: number; receiptRoll: number; nonce: number }

const RISK_TABLE: Record<Risk, readonly number[]> = {
  Low: [0, 0.5, 0.75, 1, 1.25, 1.5, 2],
  Medium: [0, 0, 0.5, 1, 1.5, 2, 3, 5],
  High: [0, 0, 0, 0.25, 0.5, 1, 3, 8, 20],
}

const TIER_COLORS = ['#293443', '#276f69', '#3c8e7d', '#a27b2b', '#c78d2a', '#a84d45', '#793251', '#5c2f67', '#311d4f']

function makeSegments(count: number, risk: Risk): PrizeWheelSegment[] {
  const multipliers = RISK_TABLE[risk]
  return Array.from({ length: count }, (_, index) => {
    const tier = multipliers[index % multipliers.length]
    return {
      label: `${tier}×`,
      value: tier,
      color: TIER_COLORS[index % TIER_COLORS.length],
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
  const [segmentCount, setSegmentCount] = useState(20)
  const [selectedIndex, setSelectedIndex] = useState<number | undefined>()
  const [spinning, setSpinning] = useState(false)
  const [lastReturn, setLastReturn] = useState<number | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const roundRef = useRef<Round | null>(null)
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const segments = useMemo(() => makeSegments(segmentCount, risk), [segmentCount, risk])
  const topMultiplier = useMemo(() => Math.max(...RISK_TABLE[risk]), [risk])

  const startSpin = useCallback(
    (stake: number) => {
      if (spinning) return false
      if (!placeStake(stake, 'wheel')) return false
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
      playSound(payout >= round.stake * 5 ? 'bigwin' : 'win')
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
            <div className="grid grid-cols-4 gap-1.5">
              {[10, 20, 30, 50].map((value) => (
                <button
                  type="button"
                  key={value}
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setSegmentCount(value)
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold tabular-nums transition ${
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

        {/* Center Wheel Stage */}
        <div className="flex min-h-[390px] items-center justify-center rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_center,var(--bg-stage-glow),transparent_58%),var(--bg-panel)] p-4">
          <PixiPrizeWheel
            segments={segments}
            selectedIndex={selectedIndex}
            spinning={spinning}
            turbo={turboMode}
            onSpinStart={() => playSound('spin')}
            onComplete={handleComplete}
            size={380}
          />
        </div>

        {/* Multiplier Payout Legend Bar */}
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
          {RISK_TABLE[risk].map((multiplier, index) => (
            <span
              key={`${multiplier}-${index}`}
              className="rounded-lg border bg-[var(--bg-panel)] px-3 py-1 font-extrabold tabular-nums text-[var(--text-primary)]"
              style={{ borderColor: `${TIER_COLORS[index % TIER_COLORS.length]}cc` }}
            >
              {multiplier}×
            </span>
          ))}
        </div>
      </div>
    </GameWorkspace>
  )
}

export default WheelGame
