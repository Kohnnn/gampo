import { useMemo, useRef, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiPrizeWheel, type PrizeWheelSegment } from '../../engines/wheel'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

type ColorChoice = 'Emerald' | 'Sapphire' | 'Ruby' | 'Gold'
type Round = { stake: number; predicted: ColorChoice; index: number; roll: number; nonce: number }

const COLORS: Record<ColorChoice, { multiplier: number; hex: string }> = {
  Emerald: { multiplier: 2, hex: '#149b76' },
  Sapphire: { multiplier: 3, hex: '#2773bd' },
  Ruby: { multiplier: 5, hex: '#bd3d52' },
  Gold: { multiplier: 14, hex: '#d29a31' },
}
const ORDER: ColorChoice[] = ['Emerald', 'Sapphire', 'Ruby', 'Gold']

const segments: PrizeWheelSegment[] = Array.from({ length: 16 }, (_, index) => {
  const choice = ORDER[index % ORDER.length]
  return { label: `${COLORS[choice].multiplier}×`, value: choice, color: COLORS[choice].hex }
})

function resultId() {
  return `color-${Date.now().toString(36)}-${Math.trunc(performance.now())}`
}

export function ColorPickGame() {
  const [predicted, setPredicted] = useState<ColorChoice>('Emerald')
  const [selectedIndex, setSelectedIndex] = useState<number | undefined>()
  const [spinning, setSpinning] = useState(false)
  const [lastColor, setLastColor] = useState<ColorChoice | null>(null)
  const [lastReturn, setLastReturn] = useState<number | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const roundRef = useRef<Round | null>(null)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const currentChoice = useMemo(() => COLORS[predicted], [predicted])

  const handlePlay = (stake: number) => {
    if (spinning) return
    if (!placeStake(stake, 'color')) return
    const receipt = nextRoll('color')
    const index = Math.min(segments.length - 1, Math.floor(receipt.roll * segments.length))
    roundRef.current = { stake, predicted, index, roll: receipt.roll, nonce: receipt.nonce }
    setSelectedIndex(index)
    setLastColor(null)
    setLastReturn(null)
    setSpinning(true)
    playSound('click')
  }

  const handleComplete = (segment: PrizeWheelSegment, index: number) => {
    const round = roundRef.current
    if (!round) return
    const landed = String(segment.value) as ColorChoice
    const match = landed === round.predicted
    const multiplier = COLORS[landed]?.multiplier ?? 0
    const payout = match ? round.stake * multiplier : 0
    creditReturn(payout, 'color', { color: landed, multiplier, segment: index, nonce: round.nonce })
    if (payout > 0) {
      playSound(multiplier >= 5 ? 'bigwin' : 'win')
    } else {
      playSound('lose')
    }
    const result: BetResult = {
      id: resultId(), game: 'color', stake: round.stake, payout, net: payout - round.stake,
      multiplier: match ? multiplier : 0, won: match, nonce: round.nonce, roll: round.roll, createdAt: Date.now(),
      meta: { predicted: round.predicted, landed },
    }
    setResults((current) => [result, ...current].slice(0, 12))
    setLastColor(landed)
    setLastReturn(payout)
    setSpinning(false)
    roundRef.current = null
  }

  return <GameWorkspace game="color" onPlay={handlePlay} results={results} activeRound={spinning}>
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[.22em] text-emerald-300">Color pick</p>
          <h2 className="mt-1 text-xl font-semibold text-white">Pick a color before the wheel turns</h2>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-right text-xs text-slate-400">
          <span className="block text-[10px] uppercase tracking-[.16em] text-slate-500">Latest result</span>
          <strong className="text-lg" style={{ color: lastColor ? COLORS[lastColor].hex : '#f6d77d' }}>{lastColor ?? '—'}</strong>
          <span className="ml-2 text-slate-500">{lastReturn == null ? '' : `${lastReturn.toFixed(2)} GC`}</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ORDER.map((choice) => {
          const config = COLORS[choice]
          return <button key={choice} type="button" disabled={spinning} onClick={() => { setPredicted(choice); playSound('click') }} aria-pressed={predicted === choice} className={`rounded-2xl border p-3 text-left transition ${predicted === choice ? 'ring-2 ring-white/70' : 'border-white/10 opacity-80 hover:opacity-100'} disabled:cursor-not-allowed disabled:opacity-45`} style={{ borderColor: `${config.hex}99`, background: `${config.hex}22` }}>
            <span className="block text-sm font-semibold text-white">{choice}</span>
            <span className="mt-1 block text-xs" style={{ color: config.hex }}>{config.multiplier}× return tier</span>
          </button>
        })}
      </div>
      <div className="flex min-h-[390px] items-center justify-center rounded-2xl border border-emerald-300/20 bg-[radial-gradient(circle_at_center,rgba(16,185,129,.18),transparent_56%),#10151d] p-4">
        <PixiPrizeWheel segments={segments} selectedIndex={selectedIndex} spinning={spinning} onSpinStart={() => playSound('spin')} onComplete={handleComplete} size="min(72vw, 430px)">
          <div className="absolute inset-0 grid place-items-center"><span className="rounded-full border border-white/20 bg-black/55 px-3 py-1 text-xs font-semibold text-white backdrop-blur">{predicted} · {currentChoice.multiplier}×</span></div>
        </PixiPrizeWheel>
      </div>
      <p className="text-center text-xs text-slate-500">The highlighted swatch is your prediction. Four equal color groups fill the wheel.</p>
    </div>
  </GameWorkspace>
}

export default ColorPickGame
