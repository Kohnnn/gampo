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
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#ffce00]">Prize Wheel</p>
            <h2 className="mt-1 text-xl font-black text-white">Choose a profile, then spin</h2>
          </div>
          <div className="rounded-xl border border-[#2f4553] bg-[#0f212e] px-3 py-2 text-right text-xs text-[#7f94a8]">
            <span className="block text-[10px] uppercase tracking-[0.16em] text-[#7f94a8]">Last return</span>
            <strong className="text-lg text-[#00e701] tabular-nums">
              {lastReturn == null ? '—' : `${lastReturn.toFixed(2)} GC`}
            </strong>
          </div>
        </div>
        <div className="grid gap-3 rounded-2xl border border-[#2f4553] bg-[#0f212e] p-3 md:grid-cols-[1fr_1fr_auto]">
          <div>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f94a8]">Risk profile</p>
            <div className="grid grid-cols-3 gap-1.5">
              {(['Low', 'Medium', 'High'] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  disabled={spinning}
                  onClick={() => setRisk(value)}
                  className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                    risk === value
                      ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00]'
                      : 'border-[#2f4553] text-[#b1bad3] hover:text-white'
                  } disabled:opacity-40`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f94a8]">Segments</p>
            <div className="grid grid-cols-4 gap-1.5">
              {[10, 20, 30, 50].map((value) => (
                <button
                  type="button"
                  key={value}
                  disabled={spinning}
                  onClick={() => setSegmentCount(value)}
                  className={`rounded-lg border px-2 py-2 text-xs font-bold transition ${
                    segmentCount === value
                      ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                      : 'border-[#2f4553] text-[#b1bad3] hover:text-white'
                  } disabled:opacity-40`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-end justify-end text-xs text-[#7f94a8]">
            <span>
              {segments.length} slices · {risk.toLowerCase()} spread
            </span>
          </div>
        </div>
        <div className="flex min-h-[390px] items-center justify-center rounded-2xl border border-[#2f4553] bg-[radial-gradient(circle_at_center,rgba(216,163,57,0.16),transparent_56%),#0f212e] p-4">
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
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-[#b1bad3]">
          {RISK_TABLE[risk].map((multiplier, index) => (
            <span
              key={`${multiplier}-${index}`}
              className="rounded-full border border-[#2f4553] px-2.5 py-1 font-bold"
              style={{ borderColor: `${TIER_COLORS[index % TIER_COLORS.length]}aa` }}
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
