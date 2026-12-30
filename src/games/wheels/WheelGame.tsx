import { useMemo, useRef, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiPrizeWheel, type PrizeWheelSegment } from '../../engines/wheel'
import { nextRoll } from '../../core/rng'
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

export function WheelGame() {
  const [risk, setRisk] = useState<Risk>('Medium')
  const [segmentCount, setSegmentCount] = useState(20)
  const [selectedIndex, setSelectedIndex] = useState<number | undefined>()
  const [spinning, setSpinning] = useState(false)
  const [lastReturn, setLastReturn] = useState<number | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const roundRef = useRef<Round | null>(null)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const segments = useMemo(() => makeSegments(segmentCount, risk), [segmentCount, risk])

  const handlePlay = (stake: number) => {
    if (spinning) return
    if (!placeStake(stake, 'wheel')) return
    const receipt = nextRoll('wheel')
    const index = Math.min(segments.length - 1, Math.floor(receipt.roll * segments.length))
    roundRef.current = { stake, index, receiptRoll: receipt.roll, nonce: receipt.nonce }
    setSelectedIndex(index)
    setLastReturn(null)
    setSpinning(true)
    playSound('click')
  }

  const handleComplete = (segment: PrizeWheelSegment, index: number) => {
    const round = roundRef.current
    if (!round) return
    const multiplier = Number(segment.value) || 0
    const payout = Math.max(0, round.stake * multiplier)
    creditReturn(payout, 'wheel', { multiplier, segment: index, nonce: round.nonce })
    if (payout > 0) {
      playSound(payout >= round.stake * 5 ? 'bigwin' : 'win')
    } else {
      playSound('lose')
    }
    const result: BetResult = {
      id: resultId(), game: 'wheel', stake: round.stake, payout, net: payout - round.stake,
      multiplier, won: payout > 0, nonce: round.nonce, roll: round.receiptRoll, createdAt: Date.now(),
      meta: { risk, segments: segments.length },
    }
    setResults((current) => [result, ...current].slice(0, 12))
    setLastReturn(payout)
    setSpinning(false)
    roundRef.current = null
  }

  return <GameWorkspace game="wheel" onPlay={handlePlay} results={results} activeRound={spinning}>
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[.22em] text-gold-300">Prize wheel</p>
          <h2 className="mt-1 text-xl font-semibold text-white">Choose a profile, then spin</h2>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-right text-xs text-slate-400">
          <span className="block text-[10px] uppercase tracking-[.16em] text-slate-500">Last return</span>
          <strong className="text-lg text-gold-200">{lastReturn == null ? '—' : `${lastReturn.toFixed(2)} GC`}</strong>
        </div>
      </div>
      <div className="grid gap-3 rounded-2xl border border-white/10 bg-black/20 p-3 md:grid-cols-[1fr_1fr_auto]">
        <div>
          <p className="mb-2 text-[10px] uppercase tracking-[.16em] text-slate-500">Risk profile</p>
          <div className="grid grid-cols-3 gap-1.5">
            {(['Low', 'Medium', 'High'] as const).map((value) => <button type="button" key={value} disabled={spinning} onClick={() => setRisk(value)} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${risk === value ? 'border-gold-300 bg-gold-300/15 text-gold-100' : 'border-white/10 text-slate-400 hover:text-white'} disabled:opacity-40`}>{value}</button>)}
          </div>
        </div>
        <div>
          <p className="mb-2 text-[10px] uppercase tracking-[.16em] text-slate-500">Segments</p>
          <div className="grid grid-cols-4 gap-1.5">
            {[10, 20, 30, 50].map((value) => <button type="button" key={value} disabled={spinning} onClick={() => setSegmentCount(value)} className={`rounded-lg border px-2 py-2 text-xs font-semibold ${segmentCount === value ? 'border-emerald-300 bg-emerald-300/15 text-emerald-100' : 'border-white/10 text-slate-400 hover:text-white'} disabled:opacity-40`}>{value}</button>)}
          </div>
        </div>
        <div className="flex items-end justify-end text-xs text-slate-500"><span>{segments.length} slices · {risk.toLowerCase()} spread</span></div>
      </div>
      <div className="flex min-h-[390px] items-center justify-center rounded-2xl border border-gold-300/20 bg-[radial-gradient(circle_at_center,rgba(216,163,57,.18),transparent_56%),#10151d] p-4">
        <PixiPrizeWheel segments={segments} selectedIndex={selectedIndex} spinning={spinning} onSpinStart={() => playSound('spin')} onComplete={handleComplete} size="min(72vw, 430px)" />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-400">
        {RISK_TABLE[risk].map((multiplier, index) => <span key={`${multiplier}-${index}`} className="rounded-full border border-white/10 px-2.5 py-1" style={{ borderColor: `${TIER_COLORS[index % TIER_COLORS.length]}aa` }}>{multiplier}×</span>)}
      </div>
    </div>
  </GameWorkspace>
}

export default WheelGame
