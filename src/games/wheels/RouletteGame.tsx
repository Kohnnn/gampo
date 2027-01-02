import { useCallback, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Compass, Flame, RotateCcw, Snowflake, Trash2, Undo2 } from 'lucide-react'
import type { BetResult } from '../../core/types'
import { nextRoll } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import {
  EUROPEAN_ROULETTE_NUMBERS,
  PixiRouletteWheel,
  type FeltBetKey,
  type PixiRouletteWheelHandle,
  type RouletteNumber,
} from '../../engines/wheel'
import { FRENCH_CALL_BETS, getWheelNeighbors } from '../../engines/wheel/EuropeanFelt'
import { chipDenominationForAmount, type ChipValue } from '../../engines/table/ChipStack'

type BetMap = Partial<Record<FeltBetKey | string, number>>

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const CHIP_VALUES: ChipValue[] = [1, 5, 25, 100, 500]
const CHIP_STYLE: Record<ChipValue, { body: string; edge: string; stripe: string; inlay: string; text: string; ring: string }> = {
  1: { body: '#e5e7eb', edge: '#94a3b8', stripe: '#1d4ed8', inlay: '#f8fafc', text: '#0f172a', ring: '#475569' },
  5: { body: '#c81e3a', edge: '#7f1125', stripe: '#f8fafc', inlay: '#fff5f7', text: '#9f1239', ring: '#fda4af' },
  25: { body: '#0c8a4b', edge: '#06552e', stripe: '#f5d26a', inlay: '#ecfdf5', text: '#065f46', ring: '#6ee7b7' },
  100: { body: '#182433', edge: '#090e15', stripe: '#eab308', inlay: '#1e293b', text: '#fde68a', ring: '#facc15' },
  500: { body: '#6b21a8', edge: '#3b0764', stripe: '#f5d26a', inlay: '#faf5ff', text: '#581c87', ring: '#d8b4fe' },
}

// Authentic European 3-row x 12-column board order (top row: 3,6..36; mid: 2,5..35; bottom: 1,4..34)
const BOARD_ROWS: readonly (readonly number[])[] = [
  [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36],
  [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35],
  [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34],
]

const COLUMN_ROW_KEYS: readonly FeltBetKey[] = ['column:third', 'column:second', 'column:first']

function getCoveredNumbers(key: string | null): Set<number> {
  const set = new Set<number>()
  if (!key) return set
  if (key.startsWith('neighbors:')) {
    const center = Number(key.slice(10))
    if (Number.isFinite(center)) {
      getWheelNeighbors(center, 2).forEach((n) => set.add(n))
    }
    return set
  }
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

function compactChipAmount(amount: number): string {
  if (amount >= 1000) return `${(amount / 1000).toFixed(amount % 1000 === 0 ? 0 : 1)}K`
  return String(Math.round(amount))
}

function PlacedClayChipStack({ amount }: { amount: number }) {
  const denom = chipDenominationForAmount(amount)
  const tone = CHIP_STYLE[denom]
  const layers = amount >= 250 ? 4 : amount >= 100 ? 3 : amount >= 25 ? 2 : 1
  return (
    <motion.span
      key={`${denom}-${amount}`}
      initial={{ scale: 0.72, y: -5, opacity: 0.6 }}
      animate={{ scale: 1, y: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 420, damping: 24 }}
      aria-label={`${amount} GC clay chip stack`}
      className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
    >
      {Array.from({ length: layers - 1 }).map((_, idx) => (
        <span
          key={idx}
          className="absolute inset-0 rounded-full"
          style={{
            transform: `translateY(${(idx + 1) * 2.5}px)`,
            backgroundColor: tone.edge,
            opacity: 0.9 - idx * 0.14,
          }}
        />
      ))}
      <span
        className="relative grid h-[26px] min-w-[26px] place-items-center rounded-full shadow-[0_5px_12px_rgba(0,0,0,0.68)]"
        style={{
          background: `repeating-conic-gradient(from -10deg, ${tone.stripe} 0deg 18deg, ${tone.body} 18deg 60deg)`,
          border: `1.5px solid ${tone.edge}`,
        }}
      >
        <span
          className="grid h-[18px] min-w-[18px] place-items-center rounded-full px-0.5 text-[8.5px] font-black leading-none tabular-nums"
          style={{
            backgroundColor: tone.inlay,
            color: tone.text,
            border: `1px dashed ${tone.ring}`,
          }}
        >
          {compactChipAmount(amount)}
        </span>
      </span>
    </motion.span>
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
  const [racetrackEnabled, setRacetrackEnabled] = useState(true)
  const [neighborsMode, setNeighborsMode] = useState(true)
  const [hoveredBetKey, setHoveredBetKey] = useState<string | null>(null)
  const [message, setMessage] = useState('Select a clay chip and place positions on the European felt')

  const pendingReceiptRef = useRef<ReturnType<typeof nextRoll> | null>(null)
  const activeBetsRef = useRef<BetMap>({})
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(97.3, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const totalStake = useMemo(
    () => Object.values(bets).reduce<number>((sum, amount) => sum + (amount ?? 0), 0),
    [bets],
  )

  const coveredOnHover = useMemo(() => getCoveredNumbers(hoveredBetKey), [hoveredBetKey])

  // Hot / Cold Number Radar computed from recent spins
  const radar = useMemo(() => {
    const counts = new Map<number, number>()
    for (const num of EUROPEAN_ROULETTE_NUMBERS) counts.set(num, 0)
    for (const spin of recent) {
      counts.set(spin.value, (counts.get(spin.value) ?? 0) + 1)
    }

    const sortedHot = Array.from(counts.entries())
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, 4)

    const sortedCold = Array.from(counts.entries())
      .sort((a, b) => a[1] - b[1] || a[0] - b[0])
      .slice(0, 4)

    return { hot: sortedHot, cold: sortedCold }
  }, [recent])

  const chooseBet = useCallback(
    (key: string) => {
      if (spinning) return
      triggerHaptic('tap')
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
      triggerHaptic('spinKick')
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
      setRecent((current) => [{ id: `spin-${Date.now()}-${number}`, value: number }, ...current].slice(0, 60))
      const receipt = pendingReceiptRef.current
      const roundBets = activeBetsRef.current
      const stake = Object.values(roundBets).reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
      let payout = 0
      Object.entries(roundBets).forEach(([key, amount]) => {
        const baseMult = winningBet(key, number)
        if (baseMult > 0) {
          const effMult = oddsPayoutMultiplier(baseMult, 0.973, oddsMode)
          payout = round2(payout + (amount ?? 0) * effMult)
        }
      })
      creditReturn(payout, 'roulette', { number, nonce: receipt?.nonce })
      const roundMultiplier = stake > 0 ? round2(payout / stake) : 0
      const hitStraightUp = Boolean(roundBets[`number:${number}`])
      if (payout > 0) {
        if (hitStraightUp || roundMultiplier >= 10) {
          setCutIn({
            id: `roulette-win-${Date.now()}-${number}`,
            title: hitStraightUp
              ? `STRAIGHT UP #${number}!`
              : `${formatMultiplier(roundMultiplier)} SPIN!`,
            subtitle: `Pocket #${number} · ${formatCredits(payout)}`,
            badge: hitStraightUp ? '36× STRAIGHT HIT' : 'ROULETTE BIG HIT',
            mascotSrc: '/assets/games/hosts/host-roulette-win.webp',
            accentHex: number === 0 ? '#00e701' : '#f5cf6b',
            secondaryHex: '#083223',
            durationMs: 1150,
          })
          triggerHaptic('bigWin')
        } else {
          triggerHaptic('win')
        }
        if (roundMultiplier >= getBigWinThreshold('roulette')) {
          setBigWin({ amount: payout, multiplier: roundMultiplier })
          playSound('bigwin')
        } else {
          playSound('win')
        }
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
    [creditReturn, oddsMode],
  )

  const expectedMultiplier = useMemo(() => {
    const keys = Object.keys(bets)
    if (keys.length === 0) return 2
    if (keys.some((k) => k.startsWith('number:'))) return 36
    if (keys.some((k) => k.startsWith('dozen:') || k.startsWith('column:'))) return 3
    return 2
  }, [bets])

  const { hostMood, hostCallout } = useMemo<{
    hostMood: TableHostMood
    hostCallout: string | null
  }>(() => {
    if (spinning) {
      return { hostMood: 'tension', hostCallout: 'BALL IN MOTION…' }
    }
    const latest = results[0]
    if (latest) {
      const landed = typeof latest.meta?.number === 'number' ? latest.meta.number : null
      if (latest.won && (latest.multiplier >= 5 || landed === 0)) {
        const calloutText =
          landed === 0
            ? 'ZERO HIT!'
            : latest.multiplier >= 18
              ? `STRAIGHT #${landed} HIT!`
              : `${formatMultiplier(latest.multiplier)} MEGA HIT!`
        return { hostMood: 'bigwin', hostCallout: calloutText }
      }
      if (latest.won) {
        return {
          hostMood: 'win',
          hostCallout:
            landed !== null
              ? `HIT #${landed} · ${formatMultiplier(latest.multiplier)}`
              : 'WINNING POCKET!',
        }
      }
      return {
        hostMood: 'bust',
        hostCallout: landed !== null ? `POCKET #${landed} · MISS` : 'NO HIT · SPIN AGAIN',
      }
    }
    if (totalStake > 0) {
      return { hostMood: 'deal', hostCallout: 'CHIPS ON FELT!' }
    }
    return { hostMood: 'idle', hostCallout: null }
  }, [results, spinning, totalStake])

  const betDockChildren = (
    <div className="space-y-3">
      {/* 5-Denomination Clay Casino Chip Selector */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-[var(--text-secondary)]">Clay Chip Value</span>
          <span className="font-bold text-[#f5cf6b] tabular-nums">{chipValue} GC</span>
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
                className={`relative grid aspect-square place-items-center rounded-full transition tabular-nums disabled:opacity-45 ${
                  active
                    ? '-translate-y-0.5 scale-105 ring-2 ring-[#f5cf6b] ring-offset-2 ring-offset-[var(--bg-surface)]'
                    : 'opacity-85 hover:-translate-y-0.5 hover:opacity-100'
                }`}
                style={{
                  background: `repeating-conic-gradient(from -10deg, ${tone.stripe} 0deg 18deg, ${tone.body} 18deg 60deg)`,
                  border: `1.5px solid ${tone.edge}`,
                  boxShadow: `0 3px 0 ${tone.edge}, 0 6px 12px rgba(0,0,0,0.45)`,
                }}
              >
                <span
                  className="grid h-[70%] w-[70%] place-items-center rounded-full text-[10px] font-black leading-none"
                  style={{
                    backgroundColor: tone.inlay,
                    color: tone.text,
                    border: `1.5px dashed ${tone.ring}`,
                  }}
                >
                  {val}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Undo / Clear / Rebet / 2x Grid */}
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
  )

  const lastWinner = !spinning && recent[0] ? recent[0].value : null

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    spin(false)
  }, Boolean(bigWin) || !spinning)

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
      <div className="flex w-full flex-col gap-3.5">
        {/* Top Live Recent-Spins Strip + Hot / Cold Number Radar */}
        <div className="flex flex-col gap-2 rounded-2xl border border-[#b78f44]/35 bg-[#0b1c17]/90 px-3.5 py-2.5 shadow-inner">
          <div
            aria-label="Recent roulette numbers"
            className="no-scrollbar flex min-h-[30px] items-center justify-between gap-2 overflow-x-auto"
          >
            <span className="shrink-0 text-xs font-semibold text-[#d7e5dd]">{message}</span>
            <div className="flex items-center gap-1.5">
              <AnimatePresence initial={false}>
                {recent.length === 0 ? (
                  <span className="text-xs font-semibold text-[#89a598]">
                    Recent spins appear here
                  </span>
                ) : (
                  recent.slice(0, 14).map((item, idx) => {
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
                              : 'border border-[#384d5b] bg-[#16222c] text-slate-100'
                        } ${idx === 0 ? 'ring-2 ring-[#f5cf6b] ring-offset-1 ring-offset-[#0b1c17]' : ''}`}
                      >
                        {item.value}
                      </motion.span>
                    )
                  })
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* Hot / Cold Number Radar Pill Strip */}
          <div
            aria-label="Hot and cold number radar"
            className="flex flex-wrap items-center justify-between gap-2 border-t border-[#d6b25e]/15 pt-2 text-[11px]"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-[#f97316]/45 bg-[#f97316]/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#fdba74]">
                <Flame className="h-3 w-3" />
                Hot
              </span>
              {radar.hot.length === 0 ? (
                <span className="text-[10px] font-semibold text-[#7d998d]">Spin to populate radar</span>
              ) : (
                radar.hot.map(([num, hits]) => (
                  <button
                    key={`hot-${num}`}
                    type="button"
                    disabled={spinning}
                    onMouseEnter={() => setHoveredBetKey(`number:${num}`)}
                    onMouseLeave={() => setHoveredBetKey(null)}
                    onClick={() => chooseBet(`number:${num}`)}
                    title={`Bet ${chipValue} GC on hot #${num} (${hits} hit${hits > 1 ? 's' : ''})`}
                    className="inline-flex items-center gap-1 rounded-full border border-[#f59e0b]/45 bg-[#2c190c] px-2 py-0.5 text-[10px] font-black text-[#fde68a] tabular-nums transition hover:border-[#fde68a] hover:brightness-115 disabled:opacity-45"
                  >
                    <span>{num}</span>
                    <span className="text-[9px] text-[#fb923c]">×{hits}</span>
                  </button>
                ))
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-[#38bdf8]/45 bg-[#38bdf8]/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#7dd3fc]">
                <Snowflake className="h-3 w-3" />
                Cold
              </span>
              {radar.cold.map(([num, hits]) => (
                <button
                  key={`cold-${num}`}
                  type="button"
                  disabled={spinning}
                  onMouseEnter={() => setHoveredBetKey(`number:${num}`)}
                  onMouseLeave={() => setHoveredBetKey(null)}
                  onClick={() => chooseBet(`number:${num}`)}
                  title={`Bet ${chipValue} GC on cold #${num} (${hits} hit${hits === 1 ? '' : 's'})`}
                  className="inline-flex items-center gap-1 rounded-full border border-[#38bdf8]/35 bg-[#0e2231] px-2 py-0.5 text-[10px] font-black text-[#bae6fd] tabular-nums transition hover:border-[#7dd3fc] hover:brightness-115 disabled:opacity-45"
                >
                  <span>{num}</span>
                  {hits > 0 && <span className="text-[9px] opacity-75">×{hits}</span>}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Main Split: Mahogany European Wheel Showcase + Emerald-Brass Betting Felt */}
        <div className="grid gap-4 2xl:grid-cols-[276px_minmax(0,1fr)] 2xl:items-center">
          {/* Mahogany Wheel Showcase + Live2D Neon Croupier */}
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-[#b78f44]/60 bg-[radial-gradient(circle_at_50%_45%,#28150e_0%,#140b08_78%)] p-3 shadow-[0_18px_40px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,232,163,0.28)]">
            <Live2DTableHost
              hostId="roulette"
              mood={hostMood}
              callout={hostCallout}
              compact
              className="w-full"
            />
            <PixiRouletteWheel
              ref={wheelRef}
              target={target}
              turbo={turboMode}
              onComplete={onComplete}
              size={252}
            />
          </div>

          {/* Luxury Emerald-Gold Interactive European Betting Board */}
          <div className="flex flex-col gap-3 rounded-2xl border-2 border-[#b78f44]/55 bg-[radial-gradient(ellipse_at_50%_20%,#0e4f38_0%,#083223_62%,#051f16_100%)] p-3.5 shadow-[inset_0_0_50px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,238,185,0.2)] sm:p-4">
            {/* Board Top Bar: French Racetrack & Neighbors ±2 Controls + Last Outcome */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setRacetrackEnabled((prev) => !prev)
                  }}
                  aria-pressed={racetrackEnabled}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-extrabold transition ${
                    racetrackEnabled
                      ? 'border-[#f5cf6b] bg-[#f5cf6b]/20 text-[#fde68a]'
                      : 'border-[#d6b25e]/35 bg-[#07261b] text-[#c7dcd1] hover:text-white'
                  }`}
                >
                  <Compass className="h-3.5 w-3.5" />
                  <span>French Racetrack</span>
                </button>
                {racetrackEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      setNeighborsMode((prev) => !prev)
                    }}
                    aria-pressed={neighborsMode}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                      neighborsMode
                        ? 'border-[#10d978] bg-[#10d978]/18 text-[#6ee7b7]'
                        : 'border-[#d6b25e]/30 bg-[#07261b] text-[#a9c5b8] hover:text-white'
                    }`}
                  >
                    Neighbors ±2: {neighborsMode ? 'ON' : 'OFF'}
                  </button>
                )}
              </div>

              {results[0] && (
                <span className="text-[11px] font-bold text-[#d7e5dd] tabular-nums">
                  Last:{' '}
                  <strong className={results[0].won ? 'text-[#6ee7b7]' : 'text-[#9bb8aa]'}>
                    {formatMultiplier(results[0].multiplier)} · {formatCredits(results[0].payout)}
                  </strong>
                </span>
              )}
            </div>

            {/* Interactive French Racetrack & Call Bets Bar */}
            <AnimatePresence>
              {racetrackEnabled && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden"
                >
                  <div className="space-y-2 rounded-xl border border-[#d6b25e]/40 bg-[#062218]/90 p-2.5 shadow-inner">
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {FRENCH_CALL_BETS.map((call) => (
                        <button
                          key={call.id}
                          type="button"
                          disabled={spinning}
                          onMouseEnter={() => setHoveredBetKey(call.id)}
                          onMouseLeave={() => setHoveredBetKey(null)}
                          onClick={() => placeCallBet(call.numbers, call.label)}
                          className="rounded-lg border border-[#d6b25e]/40 bg-[#0b3426] px-2 py-2 text-[11px] font-extrabold text-[#fcecc2] transition hover:border-[#f5cf6b] hover:bg-[#114835] disabled:opacity-45"
                        >
                          <span className="block">{call.label}</span>
                          <span className="text-[9px] font-semibold text-[#c5b37c]">
                            {call.numbers.length} nums
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-semibold text-[#a5c5b7]">
                      <span>Wheel Order Racetrack</span>
                      <span>
                        {neighborsMode
                          ? 'Hover or click any pocket to cover ±2 wheel neighbors (5 numbers)'
                          : 'Click any pocket for a straight-up bet'}
                      </span>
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
                            onMouseEnter={() =>
                              setHoveredBetKey(neighborsMode ? `neighbors:${n}` : `number:${n}`)
                            }
                            onMouseLeave={() => setHoveredBetKey(null)}
                            onClick={() => {
                              if (neighborsMode) {
                                placeCallBet(getWheelNeighbors(n, 2), `Neighbors ±2 (${n})`)
                              } else {
                                chooseBet(`number:${n}`)
                              }
                            }}
                            className={`h-7 min-w-[27px] shrink-0 rounded border border-[#d6b25e]/35 text-[10px] font-black text-white transition ${
                              isZero ? 'bg-[#00a84f]' : isRed ? 'bg-[#c81e3a]' : 'bg-[#192631]'
                            } ${
                              isHighlighted
                                ? 'brightness-125 ring-2 ring-[#f5cf6b]'
                                : 'hover:brightness-115'
                            }`}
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

            {/* Primary European Number Grid (0 + 3x12 + 2:1 Columns) */}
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
                    className={`relative row-span-3 flex items-center justify-center rounded-l-xl rounded-r-md border border-[#e3c26f]/70 bg-gradient-to-b from-[#00bc58] to-[#00823d] text-base font-black text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] transition hover:brightness-115 disabled:cursor-not-allowed ${
                      coveredOnHover.has(0) ? 'brightness-125 ring-2 ring-[#f5cf6b]' : ''
                    } ${lastWinner === 0 ? 'ring-2 ring-[#f5cf6b] shadow-[0_0_20px_rgba(245,207,107,0.65)]' : ''}`}
                  >
                    0
                    {bets['number:0'] ? <PlacedClayChipStack amount={bets['number:0']!} /> : null}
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
                                  ? 'border-[#e3c26f]/55 bg-gradient-to-b from-[#d92644] to-[#9f142b]'
                                  : 'border-[#e3c26f]/45 bg-gradient-to-b from-[#233340] to-[#141e27]'
                              } ${
                                isLit
                                  ? '-translate-y-[1px] brightness-125 ring-2 ring-[#f5cf6b] shadow-[0_0_14px_rgba(245,207,107,0.5)]'
                                  : 'hover:brightness-115'
                              } ${
                                isWinner
                                  ? 'ring-2 ring-[#10d978] shadow-[0_0_22px_rgba(16,217,120,0.65)]'
                                  : ''
                              }`}
                            >
                              {num}
                              {placedAmount ? <PlacedClayChipStack amount={placedAmount} /> : null}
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
                          className={`relative flex h-11 items-center justify-center rounded-md border text-xs font-extrabold transition disabled:cursor-not-allowed ${
                            hoveredBetKey === colKey
                              ? 'border-[#f5cf6b] bg-[#14553e] text-white'
                              : 'border-[#d6b25e]/45 bg-[#0b3929] text-[#f5e7c1] hover:bg-[#114a36]'
                          }`}
                        >
                          2:1
                          {bets[colKey] ? <PlacedClayChipStack amount={bets[colKey]!} /> : null}
                        </button>
                      </div>
                    )
                  })}
                </div>

                {/* Dozens Row: 1st 12 · 2nd 12 · 3rd 12 */}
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
                            ? 'border-[#f5cf6b] bg-[#14553e] text-white'
                            : 'border-[#d6b25e]/45 bg-[#0b3929] text-[#f7eccb] hover:bg-[#114a36]'
                        }`}
                      >
                        {label}
                        {bets[key] ? <PlacedClayChipStack amount={bets[key]!} /> : null}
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
                        { key: 'low', label: '1–18', tone: 'felt' },
                        { key: 'even', label: 'EVEN', tone: 'felt' },
                        { key: 'red', label: 'RED', tone: 'red' },
                        { key: 'black', label: 'BLACK', tone: 'black' },
                        { key: 'odd', label: 'ODD', tone: 'felt' },
                        { key: 'high', label: '19–36', tone: 'felt' },
                      ] as const
                    ).map((item) => {
                      const isHovered = hoveredBetKey === item.key
                      const baseTone =
                        item.tone === 'red'
                          ? 'border-[#e3c26f]/55 bg-gradient-to-b from-[#d92644] to-[#9f142b] text-white'
                          : item.tone === 'black'
                            ? 'border-[#e3c26f]/45 bg-gradient-to-b from-[#233340] to-[#131d25] text-white'
                            : 'border-[#d6b25e]/45 bg-[#0b3929] text-[#f7eccb] hover:bg-[#114a36]'
                      return (
                        <button
                          key={item.key}
                          type="button"
                          disabled={spinning}
                          onClick={() => chooseBet(item.key)}
                          onMouseEnter={() => setHoveredBetKey(item.key)}
                          onMouseLeave={() => setHoveredBetKey(null)}
                          className={`relative flex h-10 items-center justify-center rounded-md border text-[11px] font-black tracking-wide transition disabled:cursor-not-allowed ${baseTone} ${
                            isHovered ? 'brightness-125 ring-2 ring-[#f5cf6b]' : 'hover:brightness-110'
                          }`}
                        >
                          {item.label}
                          {bets[item.key] ? <PlacedClayChipStack amount={bets[item.key]!} /> : null}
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

      {/* Sticky Mobile Thumb Action Bar (< md): Quick Chips + Red | Black | Zero + Spin CTA */}
      <div
        data-mobile-thumb-bar="roulette-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {CHIP_VALUES.map((val) => (
              <button
                key={`mob-chip-${val}`}
                type="button"
                disabled={spinning}
                onClick={() => {
                  triggerHaptic('tap')
                  playSound('click')
                  setChipValue(val)
                }}
                className={`min-h-[30px] shrink-0 rounded-lg border px-2 py-1 text-[10px] font-black tabular-nums transition ${
                  chipValue === val
                    ? 'border-[#f5cf6b] bg-[#f5cf6b]/20 text-[#fde68a]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                }`}
              >
                {val}
              </button>
            ))}
          </div>
          {totalStake > 0 && (
            <button
              type="button"
              disabled={spinning}
              onClick={() => {
                triggerHaptic('tap')
                clearBets()
              }}
              aria-label="Clear board bets"
              className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-[1fr_1fr_1fr_1.35fr] gap-1.5">
          <button
            type="button"
            disabled={spinning}
            onClick={() => chooseBet('red')}
            className="flex min-h-[42px] flex-col items-center justify-center rounded-xl border border-[#e3c26f]/55 bg-gradient-to-b from-[#d92644] to-[#9f142b] px-1 py-1 text-[11px] font-black text-white active:scale-[0.97] disabled:opacity-45"
          >
            <span>Red</span>
            {bets.red ? (
              <span className="text-[9px] text-[#fde68a] tabular-nums">{compactChipAmount(bets.red)}</span>
            ) : null}
          </button>
          <button
            type="button"
            disabled={spinning}
            onClick={() => chooseBet('black')}
            className="flex min-h-[42px] flex-col items-center justify-center rounded-xl border border-[#e3c26f]/45 bg-gradient-to-b from-[#233340] to-[#131d25] px-1 py-1 text-[11px] font-black text-white active:scale-[0.97] disabled:opacity-45"
          >
            <span>Black</span>
            {bets.black ? (
              <span className="text-[9px] text-[#fde68a] tabular-nums">{compactChipAmount(bets.black)}</span>
            ) : null}
          </button>
          <button
            type="button"
            disabled={spinning}
            onClick={() => chooseBet('number:0')}
            className="flex min-h-[42px] flex-col items-center justify-center rounded-xl border border-[#e3c26f]/70 bg-gradient-to-b from-[#00bc58] to-[#00823d] px-1 py-1 text-[11px] font-black text-white active:scale-[0.97] disabled:opacity-45"
          >
            <span>Zero</span>
            {bets['number:0'] ? (
              <span className="text-[9px] text-[#fde68a] tabular-nums">{compactChipAmount(bets['number:0'])}</span>
            ) : null}
          </button>
          <button
            type="button"
            disabled={spinning}
            onClick={() => spin(false)}
            className="gampo-cta-primary flex min-h-[42px] items-center justify-center rounded-xl px-2 py-1 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
          >
            <span className="truncate">
              {spinning ? 'Spinning…' : totalStake > 0 ? `Spin · ${compactChipAmount(totalStake)}` : 'Spin'}
            </span>
          </button>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="roulette"
        gameTitle="Roulette"
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default RouletteGame
