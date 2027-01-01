import { useCallback, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { RotateCcw, Trash2, Undo2 } from 'lucide-react'
import type { BetResult } from '../../core/types'
import { nextRoll } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier } from '../../core/format'
import { GameWorkspace } from '../../ui'
import {
  EUROPEAN_ROULETTE_NUMBERS,
  PixiRouletteWheel,
  type FeltBetKey,
  type PixiRouletteWheelHandle,
  type RouletteNumber,
} from '../../engines/wheel'

type ChipValue = 1 | 5 | 25 | 100 | 500
type BetMap = Partial<Record<FeltBetKey | string, number>>

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const CHIP_VALUES: ChipValue[] = [1, 5, 25, 100, 500]
const CHIP_STYLE: Record<ChipValue, { bg: string; rim: string; text: string }> = {
  1: { bg: '#e2e8f0', rim: '#64748b', text: '#0f172a' },
  5: { bg: '#e11d48', rim: '#fda4af', text: '#ffffff' },
  25: { bg: '#00a84f', rim: '#86efac', text: '#ffffff' },
  100: { bg: '#1d4ed8', rim: '#93c5fd', text: '#ffffff' },
  500: { bg: '#7e22ce', rim: '#d8b4fe', text: '#ffffff' },
}

// Authentic European 3-row x 12-column board order (top row: 3,6..36; mid: 2,5..35; bottom: 1,4..34)
const BOARD_ROWS: readonly (readonly number[])[] = [
  [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36],
  [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35],
  [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34],
]

const COLUMN_ROW_KEYS: readonly FeltBetKey[] = ['column:third', 'column:second', 'column:first']

const FRENCH_CALL_BETS: ReadonlyArray<{
  id: string
  label: string
  numbers: readonly number[]
}> = [
  { id: 'call:tiers', label: 'Tiers', numbers: [27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33] },
  { id: 'call:orphelins', label: 'Orphelins', numbers: [1, 20, 14, 31, 9, 17, 34, 6] },
  {
    id: 'call:voisins',
    label: 'Voisins',
    numbers: [22, 18, 29, 7, 28, 12, 35, 3, 26, 0, 32, 15, 19, 4, 21, 2, 25],
  },
  { id: 'call:zero', label: 'Jeu Zéro', numbers: [12, 35, 3, 26, 0, 32, 15] },
]

function getCoveredNumbers(key: string | null): Set<number> {
  const set = new Set<number>()
  if (!key) return set
  if (key.startsWith('number:')) {
    const n = Number(key.slice(7))
    if (Number.isFinite(n)) set.add(n)
    return set
  }
  const callBet = FRENCH_CALL_BETS.find((c) => c.id === key)
  if (callBet) {
    callBet.numbers.forEach((n) => set.add(n))
    return set
  }
  for (let n = 1; n <= 36; n += 1) {
    if (key === 'red' && RED_NUMBERS.has(n)) set.add(n)
    else if (key === 'black' && !RED_NUMBERS.has(n)) set.add(n)
    else if (key === 'even' && n % 2 === 0) set.add(n)
    else if (key === 'odd' && n % 2 === 1) set.add(n)
    else if (key === 'low' && n <= 18) set.add(n)
    else if (key === 'high' && n >= 19) set.add(n)
    else if (key === 'dozen:first' && n <= 12) set.add(n)
    else if (key === 'dozen:second' && n >= 13 && n <= 24) set.add(n)
    else if (key === 'dozen:third' && n >= 25) set.add(n)
    else if (key === 'column:first' && n % 3 === 1) set.add(n)
    else if (key === 'column:second' && n % 3 === 2) set.add(n)
    else if (key === 'column:third' && n % 3 === 0) set.add(n)
  }
  return set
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
  if (key.startsWith('number:')) return `#${key.slice(7)}`
  return (
    ({
      red: 'Red',
      black: 'Black',
      even: 'Even',
      odd: 'Odd',
      low: '1–18',
      high: '19–36',
      'dozen:first': '1st 12',
      'dozen:second': '2nd 12',
      'dozen:third': '3rd 12',
      'column:first': '2:1 Bottom',
      'column:second': '2:1 Middle',
      'column:third': '2:1 Top',
    } as Record<string, string>)[key] ?? key
  )
}

function chipColorForAmount(amount: number): { bg: string; rim: string; text: string } {
  if (amount >= 500) return CHIP_STYLE[500]
  if (amount >= 100) return CHIP_STYLE[100]
  if (amount >= 25) return CHIP_STYLE[25]
  if (amount >= 5) return CHIP_STYLE[5]
  return CHIP_STYLE[1]
}

function compactChipAmount(amount: number): string {
  if (amount >= 1000) return `${(amount / 1000).toFixed(amount % 1000 === 0 ? 0 : 1)}K`
  return String(Math.round(amount))
}

function PlacedChipBadge({ amount }: { amount: number }) {
  const tone = chipColorForAmount(amount)
  const layers = amount >= 100 ? 3 : amount >= 25 ? 2 : 1
  return (
    <span
      aria-label={`${amount} GC chip`}
      className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
    >
      {layers > 1 && (
        <span
          className="absolute inset-0 translate-y-[2.5px] rounded-full opacity-80"
          style={{ backgroundColor: tone.bg, filter: 'brightness(0.68)' }}
        />
      )}
      {layers > 2 && (
        <span
          className="absolute inset-0 translate-y-[5px] rounded-full opacity-65"
          style={{ backgroundColor: tone.bg, filter: 'brightness(0.5)' }}
        />
      )}
      <span
        className="relative grid h-[24px] min-w-[24px] place-items-center rounded-full px-1 text-[9.5px] font-black leading-none shadow-[0_4px_10px_rgba(0,0,0,0.6)] tabular-nums"
        style={{
          backgroundColor: tone.bg,
          color: tone.text,
          border: `2px dashed ${tone.rim}`,
        }}
      >
        {compactChipAmount(amount)}
      </span>
    </span>
  )
}

export function RouletteGame() {
  const wheelRef = useRef<PixiRouletteWheelHandle>(null)
  const [chipValue, setChipValue] = useState<ChipValue>(25)
  const [bets, setBets] = useState<BetMap>({})
  const [betHistoryStack, setBetHistoryStack] = useState<Array<{ key: string; delta: number }>>([])
  const [lastBets, setLastBets] = useState<BetMap>({})
  const [spinning, setSpinning] = useState(false)
  const [target, setTarget] = useState<RouletteNumber | undefined>()
  const [recent, setRecent] = useState<Array<{ id: string; value: number }>>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [racetrackEnabled, setRacetrackEnabled] = useState(false)
  const [hoveredBetKey, setHoveredBetKey] = useState<string | null>(null)
  const [message, setMessage] = useState('Select a chip and place positions on the board')

  const pendingReceiptRef = useRef<ReturnType<typeof nextRoll> | null>(null)
  const activeBetsRef = useRef<BetMap>({})
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)

  const totalStake = useMemo(
    () => Object.values(bets).reduce<number>((sum, amount) => sum + (amount ?? 0), 0),
    [bets],
  )

  const coveredOnHover = useMemo(() => getCoveredNumbers(hoveredBetKey), [hoveredBetKey])

  const chooseBet = useCallback(
    (key: string) => {
      if (spinning) return
      playSound('chip')
      setBets((current) => ({ ...current, [key]: (current[key] ?? 0) + chipValue }))
      setBetHistoryStack((stack) => [...stack, { key, delta: chipValue }])
      setMessage(`Placed ${chipValue} GC on ${labelForKey(key)}`)
    },
    [chipValue, spinning],
  )

  const placeCallBet = useCallback(
    (numbers: readonly number[], label: string) => {
      if (spinning) return
      playSound('chip')
      setBets((current) => {
        const next = { ...current }
        numbers.forEach((n) => {
          const k = `number:${n}`
          next[k] = (next[k] ?? 0) + chipValue
        })
        return next
      })
      setBetHistoryStack((stack) => [
        ...stack,
        ...numbers.map((n) => ({ key: `number:${n}`, delta: chipValue })),
      ])
      setMessage(`Placed ${label} (${numbers.length} numbers × ${chipValue} GC)`)
    },
    [chipValue, spinning],
  )

  const clearBets = useCallback(() => {
    if (spinning) return
    playSound('click')
    setBets({})
    setBetHistoryStack([])
    setMessage('Board cleared')
  }, [spinning])

  const undoBet = useCallback(() => {
    if (spinning) return
    const last = betHistoryStack[betHistoryStack.length - 1]
    if (!last) {
      const keys = Object.keys(bets)
      const fallbackKey = keys[keys.length - 1]
      if (!fallbackKey) return
      playSound('click')
      setBets((current) => {
        const next = { ...current }
        delete next[fallbackKey]
        return next
      })
      setMessage('Removed last position')
      return
    }
    playSound('click')
    setBetHistoryStack((stack) => stack.slice(0, -1))
    setBets((current) => {
      const next = { ...current }
      const updated = (next[last.key] ?? 0) - last.delta
      if (updated <= 0) delete next[last.key]
      else next[last.key] = updated
      return next
    })
    setMessage(`Removed ${last.delta} GC from ${labelForKey(last.key)}`)
  }, [betHistoryStack, bets, spinning])

  const repeatBets = useCallback(() => {
    if (spinning || Object.keys(lastBets).length === 0) return
    playSound('click')
    setBets({ ...lastBets })
    setBetHistoryStack(Object.entries(lastBets).map(([key, delta]) => ({ key, delta: delta ?? 0 })))
    setMessage('Previous positions rebet')
  }, [lastBets, spinning])

  const doubleBets = useCallback(() => {
    if (spinning || Object.keys(bets).length === 0) return
    playSound('click')
    setBets((current) =>
      Object.entries(current).reduce<BetMap>(
        (next, [key, value]) => ({ ...next, [key]: (value ?? 0) * 2 }),
        {},
      ),
    )
    setBetHistoryStack((stack) => [
      ...stack,
      ...Object.entries(bets).map(([key, delta]) => ({ key, delta: delta ?? 0 })),
    ])
    setMessage('All board positions doubled (2×)')
  }, [bets, spinning])

  const spin = useCallback(
    (isAuto = false) => {
      if (spinning) return false
      const autoPlaced = totalStake <= 0
      const fallbackBets: BetMap =
        isAuto && Object.keys(lastBets).length > 0 ? { ...lastBets } : { red: chipValue }
      const roundBets: BetMap = autoPlaced ? fallbackBets : bets
      const roundStake = Object.values(roundBets).reduce<number>((sum, v) => sum + (v ?? 0), 0)
      if (autoPlaced) {
        setBets(roundBets)
      }
      if (!placeStake(roundStake, 'roulette')) {
        setMessage('Available practice balance does not cover this table stake.')
        playSound('lose')
        return false
      }
      const receipt = nextRoll('roulette')
      const index = Math.min(
        EUROPEAN_ROULETTE_NUMBERS.length - 1,
        Math.floor(receipt.roll * EUROPEAN_ROULETTE_NUMBERS.length),
      )
      const selected = EUROPEAN_ROULETTE_NUMBERS[index]
      activeBetsRef.current = { ...roundBets }
      setTarget(selected)
      setLastBets({ ...roundBets })
      setSpinning(true)
      setMessage('No more stakes · Wheel spinning…')
      playSound('spin')
      window.setTimeout(() => wheelRef.current?.spin(selected), 40)
      pendingReceiptRef.current = receipt
      return true
    },
    [bets, chipValue, lastBets, placeStake, spinning, totalStake],
  )

  const handleAutoTick = useCallback(async () => {
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!spin(true)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [spin])

  const onComplete = useCallback(
    (number: RouletteNumber) => {
      setSpinning(false)
      setRecent((current) => [{ id: `spin-${Date.now()}-${number}`, value: number }, ...current].slice(0, 14))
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
        setMessage(`Result ${number} · Returned ${formatCredits(payout)}`)
      } else {
        playSound('lose')
        setMessage(`Result ${number} · No winning position`)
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
      setBetHistoryStack([])
      activeBetsRef.current = {}
      pendingReceiptRef.current = null
      const resolve = autoResolveRef.current
      if (resolve) {
        autoResolveRef.current = null
        resolve({ profit: payout - stake, won: payout > 0 })
      }
    },
    [creditReturn],
  )

  const expectedMultiplier = useMemo(() => {
    const keys = Object.keys(bets)
    if (keys.length === 0) return 2
    if (keys.some((k) => k.startsWith('number:'))) return 36
    if (keys.some((k) => k.startsWith('dozen:') || k.startsWith('column:'))) return 3
    return 2
  }, [bets])

  const betDockChildren = (
    <div className="space-y-3">
      {/* Sleek 5-Chip Tactile Selector */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-[var(--text-secondary)]">Chip Value</span>
          <span className="font-bold text-[var(--text-primary)] tabular-nums">{chipValue} GC</span>
        </div>
        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Roulette chip denominations">
          {CHIP_VALUES.map((val) => {
            const tone = CHIP_STYLE[val]
            const active = chipValue === val
            return (
              <button
                key={val}
                type="button"
                disabled={spinning}
                aria-pressed={active}
                onClick={() => {
                  setChipValue(val)
                  playSound('click')
                }}
                className={`relative grid aspect-square place-items-center rounded-full text-[11px] font-black transition tabular-nums disabled:opacity-45 ${
                  active
                    ? '-translate-y-0.5 scale-105 ring-2 ring-[var(--accent-primary)] ring-offset-2 ring-offset-[var(--bg-surface)]'
                    : 'opacity-85 hover:-translate-y-0.5 hover:opacity-100'
                }`}
                style={{
                  backgroundColor: tone.bg,
                  color: tone.text,
                  border: `3px dashed ${tone.rim}`,
                  boxShadow: 'inset 0 1px 2px rgba(255,255,255,0.35), 0 4px 10px rgba(0,0,0,0.4)',
                }}
              >
                {val}
              </button>
            )
          })}
        </div>
      </div>

      {/* Clean Undo / Clear / Rebet / 2x Grid */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          onClick={undoBet}
          disabled={spinning || Object.keys(bets).length === 0}
          className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[10px] font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-white disabled:opacity-35"
        >
          <Undo2 className="h-3.5 w-3.5" />
          <span>Undo</span>
        </button>
        <button
          type="button"
          onClick={clearBets}
          disabled={spinning || Object.keys(bets).length === 0}
          className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[10px] font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-white disabled:opacity-35"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Clear</span>
        </button>
        <button
          type="button"
          onClick={repeatBets}
          disabled={spinning || Object.keys(lastBets).length === 0}
          className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[10px] font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-white disabled:opacity-35"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Rebet</span>
        </button>
        <button
          type="button"
          onClick={doubleBets}
          disabled={spinning || Object.keys(bets).length === 0}
          className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[11px] font-black text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-white disabled:opacity-35"
        >
          <span>2×</span>
          <span className="text-[9px] font-semibold opacity-75">Double</span>
        </button>
      </div>

      {/* Table Stake Readout */}
      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs">
        <span className="font-semibold text-[var(--text-muted)]">Table Stake</span>
        <span className="font-extrabold text-[var(--accent-primary)] tabular-nums">
          {formatCredits(totalStake > 0 ? totalStake : chipValue)}
        </span>
      </div>
    </div>
  )

  const lastWinner = !spinning && recent[0] ? recent[0].value : null

  return (
    <GameWorkspace
      game="roulette"
      onPlay={() => spin(false)}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={expectedMultiplier}
      activeRound={spinning}
      results={results}
      betDockChildren={betDockChildren}
    >
      <div className="flex w-full flex-col gap-4">
        {/* Top Live Recent-Spins Color-Coded Pill Strip */}
        <div
          aria-label="Recent roulette numbers"
          className="no-scrollbar flex min-h-[34px] items-center justify-between gap-2 overflow-x-auto"
        >
          <span className="shrink-0 text-xs font-semibold text-[var(--text-secondary)]">
            {message}
          </span>
          <div className="flex items-center gap-1.5">
            <AnimatePresence initial={false}>
              {recent.length === 0 ? (
                <span className="text-xs font-semibold text-[var(--text-muted)]">
                  Recent spins appear here
                </span>
              ) : (
                recent.map((item, idx) => {
                  const isZero = item.value === 0
                  const isRed = RED_NUMBERS.has(item.value)
                  return (
                    <motion.span
                      key={item.id}
                      initial={turboMode ? { opacity: 1 } : { opacity: 0, x: 14, scale: 0.78 }}
                      animate={{ opacity: 1, x: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.7 }}
                      transition={{ duration: turboMode ? 0.05 : 0.18 }}
                      className={`grid h-7 min-w-[28px] shrink-0 place-items-center rounded-md px-1.5 text-xs font-black tabular-nums ${
                        isZero
                          ? 'bg-[#00a84f] text-white'
                          : isRed
                            ? 'bg-[#c81e3a] text-white'
                            : 'border border-[#334857] bg-[#1b2c38] text-slate-100'
                      } ${idx === 0 ? 'ring-2 ring-[var(--accent-gold)] ring-offset-1 ring-offset-[var(--bg-canvas)]' : ''}`}
                    >
                      {item.value}
                    </motion.span>
                  )
                })
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Main Split: Glossy European Wheel centered cleanly above full-width Stake Betting Board (side-by-side on 2xl) */}
        <div className="grid gap-4 2xl:grid-cols-[272px_minmax(0,1fr)] 2xl:items-center">
          {/* Wheel Showcase */}
          <div className="flex flex-col items-center justify-center rounded-2xl border border-[#243947] bg-[radial-gradient(circle_at_50%_45%,#172a38_0%,#0f212e_75%)] p-3 shadow-inner">
            <PixiRouletteWheel
              ref={wheelRef}
              target={target}
              turbo={turboMode}
              onComplete={onComplete}
              size={248}
            />
          </div>

          {/* Dark-Slate Interactive Stake Betting Board */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[#243947] bg-[#132430] p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:p-4">
            {/* Board Top Bar: Racetrack Toggle & Last Outcome */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setRacetrackEnabled((prev) => !prev)
                  }}
                  aria-pressed={racetrackEnabled}
                  className={`rounded-lg border px-3 py-1.5 text-[11px] font-extrabold transition ${
                    racetrackEnabled
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  French Racetrack
                </button>
                <span className="hidden text-[11px] font-semibold text-[var(--text-muted)] sm:inline">
                  Hover outside bets to highlight covered numbers
                </span>
              </div>

              {results[0] && (
                <span className="text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                  Last:{' '}
                  <strong className={results[0].won ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'}>
                    {formatMultiplier(results[0].multiplier)} · {formatCredits(results[0].payout)}
                  </strong>
                </span>
              )}
            </div>

            {/* Optional French Racetrack Oval Call-Bets Strip */}
            <AnimatePresence>
              {racetrackEnabled && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden"
                >
                  <div className="space-y-2 rounded-xl border border-[#2b4252] bg-[#0e1d27] p-2.5">
                    <div className="grid grid-cols-4 gap-1.5">
                      {FRENCH_CALL_BETS.map((call) => (
                        <button
                          key={call.id}
                          type="button"
                          disabled={spinning}
                          onMouseEnter={() => setHoveredBetKey(call.id)}
                          onMouseLeave={() => setHoveredBetKey(null)}
                          onClick={() => placeCallBet(call.numbers, call.label)}
                          className="rounded-lg border border-[#2f4757] bg-[#192d3b] px-2 py-2 text-[11px] font-extrabold text-[var(--text-primary)] transition hover:border-[var(--accent-gold)] hover:bg-[#233c4e] disabled:opacity-45"
                        >
                          {call.label}
                        </button>
                      ))}
                    </div>
                    <div className="no-scrollbar flex gap-1 overflow-x-auto pb-0.5">
                      {EUROPEAN_ROULETTE_NUMBERS.map((n) => {
                        const isHighlighted = coveredOnHover.has(n)
                        const isZero = n === 0
                        const isRed = RED_NUMBERS.has(n)
                        return (
                          <button
                            key={`rt-${n}`}
                            type="button"
                            disabled={spinning}
                            onMouseEnter={() => setHoveredBetKey(`number:${n}`)}
                            onMouseLeave={() => setHoveredBetKey(null)}
                            onClick={() => chooseBet(`number:${n}`)}
                            className={`h-7 min-w-[26px] shrink-0 rounded text-[10px] font-extrabold text-white transition ${
                              isZero ? 'bg-[#00a84f]' : isRed ? 'bg-[#c81e3a]' : 'bg-[#203240]'
                            } ${isHighlighted ? 'brightness-125 ring-2 ring-[var(--accent-gold)]' : 'hover:brightness-115'}`}
                          >
                            {n}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Primary Stake-Style Dark-Slate Number Grid (0 + 3x12 + 2:1 Columns) */}
            <div className="overflow-x-auto pb-1">
              <div className="min-w-[440px] space-y-1.5">
                <div className="grid grid-cols-[38px_repeat(12,minmax(0,1fr))_40px] grid-rows-3 gap-1">
                  {/* Zero Tile spanning 3 rows */}
                  <button
                    type="button"
                    disabled={spinning}
                    onClick={() => chooseBet('number:0')}
                    onMouseEnter={() => setHoveredBetKey('number:0')}
                    onMouseLeave={() => setHoveredBetKey(null)}
                    className={`relative row-span-3 flex items-center justify-center rounded-l-xl rounded-r-md border border-[#19c76a]/55 bg-gradient-to-b from-[#00bc58] to-[#008f43] text-base font-black text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] transition hover:brightness-115 disabled:cursor-not-allowed ${
                      coveredOnHover.has(0) ? 'brightness-125 ring-2 ring-[var(--accent-gold)]' : ''
                    } ${lastWinner === 0 ? 'ring-2 ring-[var(--accent-gold)] shadow-[0_0_20px_rgba(0,231,1,0.5)]' : ''}`}
                  >
                    0
                    {bets['number:0'] ? <PlacedChipBadge amount={bets['number:0']!} /> : null}
                  </button>

                  {/* 3 Rows x 12 Columns + Right 2:1 Column Bet Buttons */}
                  {BOARD_ROWS.map((row, rowIdx) => {
                    const colKey = COLUMN_ROW_KEYS[rowIdx]
                    return (
                      <div key={`row-${rowIdx}`} className="contents">
                        {row.map((num) => {
                          const key = `number:${num}`
                          const isRed = RED_NUMBERS.has(num)
                          const isLit = coveredOnHover.has(num)
                          const isWinner = lastWinner === num
                          const placedAmount = bets[key]
                          return (
                            <button
                              key={num}
                              type="button"
                              disabled={spinning}
                              onClick={() => chooseBet(key)}
                              onMouseEnter={() => setHoveredBetKey(key)}
                              onMouseLeave={() => setHoveredBetKey(null)}
                              className={`relative flex h-11 items-center justify-center rounded-md border text-[13px] font-black text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition duration-150 tabular-nums disabled:cursor-not-allowed ${
                                isRed
                                  ? 'border-[#e03854]/60 bg-gradient-to-b from-[#d92644] to-[#ab1831]'
                                  : 'border-[#334b5c] bg-gradient-to-b from-[#263a49] to-[#1a2a36]'
                              } ${
                                isLit
                                  ? '-translate-y-[1px] brightness-125 ring-2 ring-[#ffe066] shadow-[0_0_14px_rgba(255,224,102,0.45)]'
                                  : 'hover:brightness-115'
                              } ${
                                isWinner
                                  ? 'ring-2 ring-[var(--accent-primary)] shadow-[0_0_20px_rgba(0,231,1,0.55)]'
                                  : ''
                              }`}
                            >
                              {num}
                              {placedAmount ? <PlacedChipBadge amount={placedAmount} /> : null}
                            </button>
                          )
                        })}

                        {/* 2:1 Column Button */}
                        <button
                          type="button"
                          disabled={spinning}
                          onClick={() => chooseBet(colKey)}
                          onMouseEnter={() => setHoveredBetKey(colKey)}
                          onMouseLeave={() => setHoveredBetKey(null)}
                          className={`relative flex h-11 items-center justify-center rounded-md border text-xs font-extrabold text-[var(--text-secondary)] transition hover:border-[var(--accent-gold)]/70 hover:bg-[#233a4a] hover:text-white disabled:cursor-not-allowed ${
                            hoveredBetKey === colKey
                              ? 'border-[var(--accent-gold)] bg-[#233a4a] text-white'
                              : 'border-[#2c4353] bg-[#1a2d3a]'
                          }`}
                        >
                          2:1
                          {bets[colKey] ? <PlacedChipBadge amount={bets[colKey]!} /> : null}
                        </button>
                      </div>
                    )
                  })}
                </div>

                {/* Dozens Row: 1st 12 · 2nd 12 · 3rd 12 (aligned beneath 12 number columns) */}
                <div className="grid grid-cols-[38px_1fr_40px] gap-1">
                  <div />
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['dozen:first', '1st 12'],
                        ['dozen:second', '2nd 12'],
                        ['dozen:third', '3rd 12'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        disabled={spinning}
                        onClick={() => chooseBet(key)}
                        onMouseEnter={() => setHoveredBetKey(key)}
                        onMouseLeave={() => setHoveredBetKey(null)}
                        className={`relative flex h-10 items-center justify-center rounded-md border text-xs font-extrabold transition disabled:cursor-not-allowed ${
                          hoveredBetKey === key
                            ? 'border-[var(--accent-gold)] bg-[#253e50] text-white'
                            : 'border-[#2c4353] bg-[#1a2d3a] text-[var(--text-primary)] hover:bg-[#233a4a]'
                        }`}
                      >
                        {label}
                        {bets[key] ? <PlacedChipBadge amount={bets[key]!} /> : null}
                      </button>
                    ))}
                  </div>
                  <div />
                </div>

                {/* Even-Money Outside Row: 1–18 · EVEN · RED · BLACK · ODD · 19–36 */}
                <div className="grid grid-cols-[38px_1fr_40px] gap-1">
                  <div />
                  <div className="grid grid-cols-6 gap-1.5">
                    {(
                      [
                        { key: 'low', label: '1–18', tone: 'slate' },
                        { key: 'even', label: 'EVEN', tone: 'slate' },
                        { key: 'red', label: 'RED', tone: 'red' },
                        { key: 'black', label: 'BLACK', tone: 'black' },
                        { key: 'odd', label: 'ODD', tone: 'slate' },
                        { key: 'high', label: '19–36', tone: 'slate' },
                      ] as const
                    ).map((item) => {
                      const isHovered = hoveredBetKey === item.key
                      const baseTone =
                        item.tone === 'red'
                          ? 'border-[#e03854]/60 bg-gradient-to-b from-[#d92644] to-[#ab1831] text-white'
                          : item.tone === 'black'
                            ? 'border-[#334b5c] bg-gradient-to-b from-[#203240] to-[#142029] text-white'
                            : 'border-[#2c4353] bg-[#1a2d3a] text-[var(--text-primary)] hover:bg-[#233a4a]'
                      return (
                        <button
                          key={item.key}
                          type="button"
                          disabled={spinning}
                          onClick={() => chooseBet(item.key)}
                          onMouseEnter={() => setHoveredBetKey(item.key)}
                          onMouseLeave={() => setHoveredBetKey(null)}
                          className={`relative flex h-10 items-center justify-center rounded-md border text-[11px] font-black tracking-wide transition disabled:cursor-not-allowed ${baseTone} ${
                            isHovered ? 'brightness-125 ring-2 ring-[var(--accent-gold)]' : 'hover:brightness-110'
                          }`}
                        >
                          {item.label}
                          {bets[item.key] ? <PlacedChipBadge amount={bets[item.key]!} /> : null}
                        </button>
                      )
                    })}
                  </div>
                  <div />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </GameWorkspace>
  )
}

export default RouletteGame
