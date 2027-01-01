import { useCallback, useMemo, useRef, useState } from 'react'
import type { BetResult } from '../../core/types'
import { nextRoll } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier } from '../../core/format'
import { GameWorkspace } from '../../ui'
import { ChipStack } from '../../engines/table'
import {
  EUROPEAN_ROULETTE_NUMBERS,
  EuropeanFelt,
  PixiRouletteWheel,
  type FeltBetKey,
  type PixiRouletteWheelHandle,
  type RouletteNumber,
} from '../../engines/wheel'

type ChipValue = 1 | 5 | 25 | 100 | 500
type ChipPlacement = { label: string; value: number; color: string }
type BetMap = Partial<Record<FeltBetKey | string, number>>

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const CHIP_COLORS: Record<ChipValue, string> = {
  1: '#d6e4ef',
  5: '#ef5d68',
  25: '#55d6a1',
  100: '#55a7e8',
  500: '#bb83ee',
}
const CHIP_VALUES: ChipValue[] = [1, 5, 25, 100, 500]

function numberColor(number: number): string {
  if (number === 0) return 'text-emerald-200'
  return RED_NUMBERS.has(number) ? 'text-rose-200' : 'text-slate-200'
}

function winningBet(key: string, number: number): number {
  if (key.startsWith('number:')) return Number(key.slice(7)) === number ? 36 : 0
  if (key === 'red') return number > 0 && RED_NUMBERS.has(number) ? 2 : 0
  if (key === 'black') return number > 0 && !RED_NUMBERS.has(number) ? 2 : 0
  if (key === 'even') return number > 0 && number % 2 === 0 ? 2 : 0
  if (key === 'odd') return number % 2 === 1 ? 2 : 0
  if (key === 'low') return number >= 1 && number <= 18 ? 2 : 0
  if (key === 'high') return number >= 19 && number <= 36 ? 2 : 0
  if (key === 'dozen:first') return number >= 1 && number <= 12 ? 3 : 0
  if (key === 'dozen:second') return number >= 13 && number <= 24 ? 3 : 0
  if (key === 'dozen:third') return number >= 25 && number <= 36 ? 3 : 0
  if (key === 'column:first') return number > 0 && number % 3 === 1 ? 3 : 0
  if (key === 'column:second') return number > 0 && number % 3 === 2 ? 3 : 0
  if (key === 'column:third') return number > 0 && number % 3 === 0 ? 3 : 0
  return 0
}

function labelForKey(key: string): string {
  if (key.startsWith('number:')) return `Number ${key.slice(7)}`
  return ({
    red: 'Red', black: 'Black', even: 'Even', odd: 'Odd', low: '1–18', high: '19–36',
    'dozen:first': '1st 12', 'dozen:second': '2nd 12', 'dozen:third': '3rd 12',
    'column:first': 'Column 1', 'column:second': 'Column 2', 'column:third': 'Column 3',
  } as Record<string, string>)[key] ?? key
}

function chipFor(value: number): ChipPlacement {
  const normalized = (CHIP_VALUES.includes(value as ChipValue) ? value : 1) as ChipValue
  return { label: String(value), value, color: CHIP_COLORS[normalized] }
}

export function RouletteGame() {
  const wheelRef = useRef<PixiRouletteWheelHandle>(null)
  const [chipValue, setChipValue] = useState<ChipValue>(25)
  const [bets, setBets] = useState<BetMap>({})
  const [lastBets, setLastBets] = useState<BetMap>({})
  const [spinning, setSpinning] = useState(false)
  const [target, setTarget] = useState<RouletteNumber | undefined>()
  const [recent, setRecent] = useState<number[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [racetrackEnabled, setRacetrackEnabled] = useState(false)
  const pendingReceiptRef = useRef<ReturnType<typeof nextRoll> | null>(null)
  const activeBetsRef = useRef<BetMap>({})
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const [message, setMessage] = useState('Select a chip, then choose one or more positions on the felt.')

  const totalStake = useMemo(() => Object.values(bets).reduce<number>((sum, amount) => sum + (amount ?? 0), 0), [bets])
  const placedChips = useMemo(() => Object.entries(bets).reduce<Partial<Record<string, ChipPlacement>>>((map, [key, value]) => {
    if (value && value > 0) map[key] = chipFor(value)
    return map
  }, {}), [bets])

  const chooseBet = useCallback((key: string) => {
    if (spinning) return
    playSound('chip')
    setBets((current) => ({ ...current, [key]: (current[key] ?? 0) + chipValue }))
    setMessage(`${labelForKey(key)} selected for ${chipValue} GC.`)
  }, [chipValue, spinning])

  const clearBets = useCallback(() => {
    if (spinning) return
    playSound('click')
    setBets({})
    setMessage('Felt cleared. Select a chip and position to build a round.')
  }, [spinning])

  const undoBet = useCallback(() => {
    if (spinning) return
    const keys = Object.keys(bets)
    const key = keys[keys.length - 1]
    if (!key) return
    playSound('click')
    setBets((current) => {
      const next = { ...current }
      const amount = next[key] ?? 0
      if (amount <= chipValue) delete next[key]
      else next[key] = amount - chipValue
      return next
    })
    setMessage('Last chip removed.')
  }, [bets, chipValue, spinning])

  const repeatBets = useCallback(() => {
    if (spinning || Object.keys(lastBets).length === 0) return
    playSound('click')
    setBets({ ...lastBets })
    setMessage('Previous positions repeated. Adjust them or spin when ready.')
  }, [lastBets, spinning])

  const doubleBets = useCallback(() => {
    if (spinning || Object.keys(bets).length === 0) return
    playSound('click')
    setBets((current) => Object.entries(current).reduce<BetMap>((next, [key, value]) => ({ ...next, [key]: (value ?? 0) * 2 }), {}))
    setMessage('All selected positions doubled.')
  }, [bets, spinning])

  const spin = useCallback((isAuto = false) => {
    if (spinning) return false
    const autoPlaced = totalStake <= 0
    const fallbackBets: BetMap = isAuto && Object.keys(lastBets).length > 0 ? { ...lastBets } : { red: chipValue }
    const roundBets: BetMap = autoPlaced ? fallbackBets : bets
    const roundStake = Object.values(roundBets).reduce<number>((sum, v) => sum + (v ?? 0), 0)
    if (autoPlaced) {
      setBets(roundBets)
    }
    if (!placeStake(roundStake, 'roulette')) {
      setMessage('Your available practice credits do not cover this round.')
      playSound('lose')
      return false
    }
    const receipt = nextRoll('roulette')
    const index = Math.min(EUROPEAN_ROULETTE_NUMBERS.length - 1, Math.floor(receipt.roll * EUROPEAN_ROULETTE_NUMBERS.length))
    const selected = EUROPEAN_ROULETTE_NUMBERS[index]
    activeBetsRef.current = { ...roundBets }
    setTarget(selected)
    setLastBets({ ...roundBets })
    setSpinning(true)
    setMessage(autoPlaced ? `Placed ${formatCredits(roundStake)} on ${Object.keys(roundBets).map(labelForKey).join(', ')}. Wheel in motion…` : 'Wheel in motion…')
    playSound('spin')
    window.setTimeout(() => wheelRef.current?.spin(selected), 60)
    pendingReceiptRef.current = receipt
    return true
  }, [bets, chipValue, lastBets, placeStake, spinning, totalStake])

  const handleAutoTick = useCallback(async () => {
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!spin(true)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [spin])

  const onComplete = useCallback((number: RouletteNumber) => {
    setSpinning(false)
    setRecent((current) => [number, ...current].slice(0, 12))
    const receipt = pendingReceiptRef.current
    const roundBets = activeBetsRef.current
    const stake = Object.values(roundBets).reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
    let payout = 0
    Object.entries(roundBets).forEach(([key, amount]) => {
      payout += (amount ?? 0) * winningBet(key, number)
    })
    creditReturn(payout, 'roulette', { number, nonce: receipt?.nonce })
    if (payout > 0) {
      playSound(payout >= stake * 10 ? 'bigwin' : 'win')
      setMessage(`${number} landed. Return ${formatCredits(payout)}.`)
    } else {
      playSound('lose')
      setMessage(`${number} landed. No selected position matched.`)
    }
    const result: BetResult = {
      id: `roulette-${Date.now()}-${number}`,
      game: 'roulette',
      stake,
      payout,
      net: payout - stake,
      multiplier: stake > 0 ? payout / stake : 0,
      won: payout > 0,
      nonce: receipt?.nonce,
      roll: receipt?.roll,
      fairness: receipt ?? undefined,
      createdAt: Date.now(),
      meta: { number },
    }
    setResults((current) => [result, ...current].slice(0, 8))
    setBets({})
    activeBetsRef.current = {}
    pendingReceiptRef.current = null
    const resolve = autoResolveRef.current
    if (resolve) {
      autoResolveRef.current = null
      resolve({ profit: payout - stake, won: payout > 0 })
    }
  }, [creditReturn])

  const betDockChildren = <>
    <div>
      <p className="mb-2 text-xs font-semibold text-slate-300">Choose a chip</p>
      <ChipStack value={chipValue} selectable selected onSelect={(value) => { setChipValue(value); playSound('click') }} />
    </div>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" onClick={undoBet} disabled={spinning || Object.keys(bets).length === 0} className="rounded-lg border border-white/10 px-2 py-2 text-xs text-slate-300 disabled:opacity-40">Undo</button>
      <button type="button" onClick={clearBets} disabled={spinning || Object.keys(bets).length === 0} className="rounded-lg border border-white/10 px-2 py-2 text-xs text-slate-300 disabled:opacity-40">Clear</button>
      <button type="button" onClick={repeatBets} disabled={spinning || Object.keys(lastBets).length === 0} className="rounded-lg border border-white/10 px-2 py-2 text-xs text-slate-300 disabled:opacity-40">Repeat</button>
      <button type="button" onClick={doubleBets} disabled={spinning || Object.keys(bets).length === 0} className="rounded-lg border border-white/10 px-2 py-2 text-xs text-slate-300 disabled:opacity-40">2×</button>
    </div>
    <div className="flex items-center justify-between rounded-lg bg-black/20 px-3 py-2 text-xs"><span className="text-slate-500">Round total</span><span className="font-semibold text-gold-200">{formatCredits(totalStake > 0 ? totalStake : chipValue)}</span></div>
  </>

  const expectedMultiplier = useMemo(() => {
    const keys = Object.keys(bets)
    if (keys.length === 0) return 2
    if (keys.some((k) => k.startsWith('number:'))) return 36
    if (keys.some((k) => k.startsWith('dozen:') || k.startsWith('column:'))) return 3
    return 2
  }, [bets])

  return <GameWorkspace game="roulette" onPlay={() => spin(false)} supportsAuto onAutoTick={handleAutoTick} expectedMultiplier={expectedMultiplier} activeRound={spinning} results={results} betDockChildren={betDockChildren}>
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-[10px] uppercase tracking-[.2em] text-gold-300">European single zero</p><h2 className="text-xl font-semibold text-white">Roulette wheel</h2></div>
        <div className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-right"><p className="text-[10px] uppercase tracking-widest text-slate-500">Last result</p><p className={`text-lg font-bold ${recent[0] === undefined ? 'text-slate-500' : numberColor(recent[0])}`}>{recent[0] ?? '—'}</p></div>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(260px,0.85fr)_minmax(0,1.15fr)] xl:items-center">
        <div className="flex items-center justify-center"><PixiRouletteWheel ref={wheelRef} target={target} turbo={turboMode} onComplete={onComplete} size={340} /></div>
        <div className="space-y-3">
          <EuropeanFelt selectedNumbers={Object.keys(bets).filter((key) => key.startsWith('number:')).map((key) => Number(key.slice(7)))} placedChips={placedChips} onSelect={(key: FeltBetKey) => chooseBet(key)} onNumberSelect={(number) => chooseBet(`number:${number}`)} showRacetrack racetrackEnabled={racetrackEnabled} onRacetrackToggle={setRacetrackEnabled} />
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2.5"><span className="text-xs text-slate-300">{message}</span><span className="text-[11px] font-semibold text-gold-200">{totalStake > 0 ? `Placed: ${formatCredits(totalStake)}` : `Default Red: ${formatCredits(chipValue)}`}</span></div>
        </div>
      </div>
      <div className="flex items-center gap-2 overflow-x-auto rounded-xl border border-white/10 bg-black/20 px-3 py-2" aria-label="Recent roulette numbers"><span className="shrink-0 text-[10px] uppercase tracking-widest text-slate-500">Recent</span>{recent.length === 0 ? <span className="text-xs text-slate-600">No spins yet</span> : recent.map((number, index) => <span key={`${number}-${index}`} className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-bold ${number === 0 ? 'bg-emerald-700 text-emerald-100' : RED_NUMBERS.has(number) ? 'bg-rose-800 text-rose-100' : 'bg-slate-800 text-slate-200'}`}>{number}</span>)}</div>
      {results[0] ? <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs"><span className="text-slate-400">Last round {results[0].won ? 'matched' : 'missed'}</span><span className={results[0].won ? 'text-emerald-300' : 'text-slate-500'}>{formatMultiplier(results[0].multiplier)} · {formatCredits(results[0].payout)}</span></div> : null}
    </div>
  </GameWorkspace>
}

export default RouletteGame
