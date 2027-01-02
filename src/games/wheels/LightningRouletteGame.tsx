import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Crown,
  Eye,
  Gem,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Undo2,
  Zap,
} from 'lucide-react'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { nextFloat, nextInt, nextRoll, shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  oddsWinChance,
} from '../../core/oddsModeStore'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import {
  EUROPEAN_ROULETTE_NUMBERS,
  PixiRouletteWheel,
  type FeltBetKey,
  type PixiRouletteWheelHandle,
  type RouletteNumber,
} from '../../engines/wheel'
import { chipDenominationForAmount, type ChipValue } from '../../engines/table/ChipStack'

const GAME_SLUG = 'lightning-roulette' as GameSlug
const LIGHTNING_BASE_RTP_PCT = 97.1
const SCRATCH_BASE_RTP_PCT = 96.0

type ArenaMode = 'lightning' | 'scratch'
type SpinPhase = 'idle' | 'striking' | 'spinning'
type BetMap = Partial<Record<FeltBetKey | string, number>>

interface LightningStrike {
  number: RouletteNumber
  multiplier: 50 | 100 | 200 | 300 | 500
  boltSeed: number
}

interface ScratchTierSpec {
  id: 'bronze' | 'emerald' | 'obsidian'
  name: string
  subtitle: string
  cost: number
  foilStart: string
  foilMid: string
  foilEnd: string
  accentHex: string
  borderClass: string
  emblem: string
}

interface ScratchSymbolSpec {
  multiplier: number
  label: string
  tierName: string
  colorHex: string
  bgClass: string
  weight: number
}

interface ScratchCardState {
  id: string
  tierId: ScratchTierSpec['id']
  cost: number
  cells: ScratchSymbolSpec[]
  revealed: boolean[]
  winningMultiplier: number | null
  winningIndices: number[]
  settled: boolean
  payout: number
  receipt: FairnessReceipt
}

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])

const CHIP_VALUES: readonly ChipValue[] = [1, 5, 25, 100, 500]
const CHIP_STYLE: Record<
  ChipValue,
  { body: string; edge: string; stripe: string; inlay: string; text: string; ring: string }
> = {
  1: { body: '#e5e7eb', edge: '#94a3b8', stripe: '#1d4ed8', inlay: '#f8fafc', text: '#0f172a', ring: '#475569' },
  5: { body: '#c81e3a', edge: '#7f1125', stripe: '#f8fafc', inlay: '#fff5f7', text: '#9f1239', ring: '#fda4af' },
  25: { body: '#0c8a4b', edge: '#06552e', stripe: '#f5d26a', inlay: '#ecfdf5', text: '#065f46', ring: '#6ee7b7' },
  100: { body: '#182433', edge: '#090e15', stripe: '#eab308', inlay: '#1e293b', text: '#fde68a', ring: '#facc15' },
  500: { body: '#6b21a8', edge: '#3b0764', stripe: '#f5d26a', inlay: '#faf5ff', text: '#581c87', ring: '#d8b4fe' },
}

const BOARD_ROWS: readonly (readonly number[])[] = [
  [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36],
  [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35],
  [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34],
]

const COLUMN_ROW_KEYS: readonly FeltBetKey[] = ['column:third', 'column:second', 'column:first']

const STRIKE_COUNT_POOL: readonly number[] = [1, 2, 2, 3, 3, 3, 4, 4, 5]

const SCRATCH_TIERS: readonly ScratchTierSpec[] = [
  {
    id: 'bronze',
    name: 'Bronze Vault',
    subtitle: 'Up to 25,000 GC',
    cost: 25,
    foilStart: '#b07b42',
    foilMid: '#e6be8a',
    foilEnd: '#7d4e21',
    accentHex: '#f59e0b',
    borderClass: 'border-amber-500/60',
    emblem: 'BRONZE',
  },
  {
    id: 'emerald',
    name: 'Emerald Vault',
    subtitle: 'Up to 250,000 GC',
    cost: 250,
    foilStart: '#0f7644',
    foilMid: '#34d399',
    foilEnd: '#064e3b',
    accentHex: '#00e701',
    borderClass: 'border-[#00e701]/65',
    emblem: 'EMERALD',
  },
  {
    id: 'obsidian',
    name: 'Obsidian High-Roller',
    subtitle: 'Up to 2.5M GC',
    cost: 2500,
    foilStart: '#27272a',
    foilMid: '#f5cf6b',
    foilEnd: '#18181b',
    accentHex: '#fde047',
    borderClass: 'border-yellow-400/75',
    emblem: 'OBSIDIAN',
  },
] as const

// Calibrated 96.0% base EV scratch table (sum(mult * weight) = 0.960)
const SCRATCH_SYMBOLS: readonly ScratchSymbolSpec[] = [
  {
    multiplier: 1000,
    label: '1,000×',
    tierName: 'APEX VAULT',
    colorHex: '#fde047',
    bgClass: 'from-amber-500/35 via-yellow-400/20 to-amber-900/45 border-yellow-300/80',
    weight: 0.0001,
  },
  {
    multiplier: 500,
    label: '500×',
    tierName: 'OBSIDIAN RELIC',
    colorHex: '#e879f9',
    bgClass: 'from-fuchsia-500/30 via-purple-500/20 to-fuchsia-950/45 border-fuchsia-400/75',
    weight: 0.0002,
  },
  {
    multiplier: 100,
    label: '100×',
    tierName: 'DIAMOND CORE',
    colorHex: '#38bdf8',
    bgClass: 'from-cyan-500/30 via-sky-500/20 to-cyan-950/45 border-cyan-300/75',
    weight: 0.0008,
  },
  {
    multiplier: 25,
    label: '25×',
    tierName: 'ROYAL CROWN',
    colorHex: '#fb923c',
    bgClass: 'from-orange-500/28 via-amber-500/18 to-orange-950/40 border-orange-400/65',
    weight: 0.004,
  },
  {
    multiplier: 10,
    label: '10×',
    tierName: 'GOLD BULLION',
    colorHex: '#facc15',
    bgClass: 'from-yellow-500/24 via-amber-400/14 to-yellow-950/40 border-yellow-400/55',
    weight: 0.012,
  },
  {
    multiplier: 5,
    label: '5×',
    tierName: 'EMERALD BAR',
    colorHex: '#00e701',
    bgClass: 'from-emerald-500/24 via-green-500/14 to-emerald-950/40 border-emerald-400/55',
    weight: 0.028,
  },
  {
    multiplier: 2,
    label: '2×',
    tierName: 'NEON CHIP',
    colorHex: '#34d399',
    bgClass: 'from-teal-500/20 via-emerald-500/12 to-slate-900/50 border-teal-400/45',
    weight: 0.095,
  },
  {
    multiplier: 1,
    label: '1×',
    tierName: 'VAULT TOKEN',
    colorHex: '#cbd5e1',
    bgClass: 'from-slate-500/20 via-slate-600/12 to-slate-900/55 border-slate-400/40',
    weight: 0.13,
  },
] as const

function pickLightningMultiplier(roll: number): 50 | 100 | 200 | 300 | 500 {
  if (roll < 0.42) return 50
  if (roll < 0.70) return 100
  if (roll < 0.86) return 200
  if (roll < 0.95) return 300
  return 500
}

function getCoveredNumbers(key: string | null): Set<number> {
  const set = new Set<number>()
  if (!key) return set
  if (key.startsWith('number:')) {
    const n = Number(key.slice(7))
    if (Number.isFinite(n)) set.add(n)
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

/**
 * Classic Lightning Roulette payout ruleset:
 * - Straight-Up struck by Lightning pays the struck 50x-500x multiplier.
 * - Standard Straight-Up pays 30x (29:1 + stake).
 * - Outside bets pay standard 2x / 3x.
 */
function lightningWinningMultiplier(
  key: string,
  number: number,
  lightningMap: Map<number, number>,
): { multiplier: number; struck: boolean } {
  if (key.startsWith('number:')) {
    const targetNum = Number(key.slice(7))
    if (targetNum !== number) return { multiplier: 0, struck: false }
    const struckMult = lightningMap.get(number)
    if (struckMult) return { multiplier: struckMult, struck: true }
    return { multiplier: 30, struck: false }
  }
  if (key === 'red') return { multiplier: number > 0 && RED_NUMBERS.has(number) ? 2 : 0, struck: false }
  if (key === 'black') return { multiplier: number > 0 && !RED_NUMBERS.has(number) ? 2 : 0, struck: false }
  if (key === 'even') return { multiplier: number > 0 && number % 2 === 0 ? 2 : 0, struck: false }
  if (key === 'odd') return { multiplier: number % 2 === 1 ? 2 : 0, struck: false }
  if (key === 'low') return { multiplier: number >= 1 && number <= 18 ? 2 : 0, struck: false }
  if (key === 'high') return { multiplier: number >= 19 && number <= 36 ? 2 : 0, struck: false }
  if (key === 'dozen:first') return { multiplier: number >= 1 && number <= 12 ? 3 : 0, struck: false }
  if (key === 'dozen:second') return { multiplier: number >= 13 && number <= 24 ? 3 : 0, struck: false }
  if (key === 'dozen:third') return { multiplier: number >= 25 && number <= 36 ? 3 : 0, struck: false }
  if (key === 'column:first') return { multiplier: number > 0 && number % 3 === 1 ? 3 : 0, struck: false }
  if (key === 'column:second') return { multiplier: number > 0 && number % 3 === 2 ? 3 : 0, struck: false }
  if (key === 'column:third') return { multiplier: number > 0 && number % 3 === 0 ? 3 : 0, struck: false }
  return { multiplier: 0, struck: false }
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
      initial={{ scale: 0.72, y: -4, opacity: 0.6 }}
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
            transform: `translateY(${(idx + 1) * 2}px)`,
            backgroundColor: tone.edge,
            opacity: 0.9 - idx * 0.14,
          }}
        />
      ))}
      <span
        className="relative grid h-[24px] min-w-[24px] place-items-center rounded-full shadow-[0_4px_10px_rgba(0,0,0,0.68)]"
        style={{
          background: `repeating-conic-gradient(from -10deg, ${tone.stripe} 0deg 18deg, ${tone.body} 18deg 60deg)`,
          border: `1.5px solid ${tone.edge}`,
        }}
      >
        <span
          className="grid h-[17px] min-w-[17px] place-items-center rounded-full px-0.5 text-[8px] font-black leading-none tabular-nums"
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

function generateDeterministicScratchCard(
  tier: ScratchTierSpec,
  oddsMode: ReturnType<typeof oddsModeStore.getState>['mode'],
): ScratchCardState {
  const receipt = nextRoll('lightning-roulette:scratch')
  const baseTotalWinProb = SCRATCH_SYMBOLS.reduce((sum, s) => sum + s.weight, 0)
  const boostedTotalWinProb = oddsWinChance(baseTotalWinProb, oddsMode)
  const probScale = baseTotalWinProb > 0 ? boostedTotalWinProb / baseTotalWinProb : 1

  let cumulative = 0
  let chosenWin: ScratchSymbolSpec | null = null
  for (const sym of SCRATCH_SYMBOLS) {
    cumulative += sym.weight * probScale
    if (receipt.roll < cumulative) {
      chosenWin = sym
      break
    }
  }

  const rawCells: ScratchSymbolSpec[] = []
  if (chosenWin) {
    rawCells.push(chosenWin, chosenWin, chosenWin)
    const decoys = shuffle(
      `scratch:decoys:${receipt.nonce}`,
      SCRATCH_SYMBOLS.filter((s) => s.multiplier !== chosenWin.multiplier),
    )
    // Add 2 near-miss pairs + 2 singles from non-winning symbols (never another triple)
    rawCells.push(decoys[0], decoys[0], decoys[1], decoys[1], decoys[2], decoys[3])
  } else {
    // Miss board: tempting near-miss pairs, strictly max 2 of any symbol!
    const pool = shuffle(`scratch:miss:${receipt.nonce}`, SCRATCH_SYMBOLS)
    rawCells.push(
      pool[0],
      pool[0],
      pool[1],
      pool[1],
      pool[2],
      pool[2],
      pool[3],
      pool[3],
      pool[4],
    )
  }

  const cells = shuffle(`scratch:layout:${receipt.nonce}`, rawCells)
  const winningIndices = chosenWin
    ? cells.reduce<number[]>((acc, cell, idx) => {
        if (cell.multiplier === chosenWin.multiplier) acc.push(idx)
        return acc
      }, [])
    : []

  return {
    id: `scratch-${Date.now()}-${receipt.nonce}`,
    tierId: tier.id,
    cost: tier.cost,
    cells,
    revealed: Array.from({ length: 9 }, () => false),
    winningMultiplier: chosenWin?.multiplier ?? null,
    winningIndices,
    settled: false,
    payout: 0,
    receipt,
  }
}

interface ScratchFoilTileProps {
  index: number
  cardId: string
  tier: ScratchTierSpec
  symbol: ScratchSymbolSpec
  revealed: boolean
  isWinner: boolean
  settled: boolean
  registerScratchFn: (idx: number, fn: ((clientX: number, clientY: number) => void) | null) => void
  onReveal: (idx: number) => void
  onPointerScratchStart: (idx: number, clientX: number, clientY: number) => void
}

/**
 * Individual tactile metallic foil scratch cell powered by an HTML5 Canvas mask.
 * Supports one-tap reveal AND seamless multi-tile pointer-drag foil scratching on mouse & touch.
 */
function ScratchFoilTile({
  index,
  cardId,
  tier,
  symbol,
  revealed,
  isWinner,
  settled,
  registerScratchFn,
  onReveal,
  onPointerScratchStart,
}: ScratchFoilTileProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const clearedBucketsRef = useRef<Set<number>>(new Set())
  const lastSoundAtRef = useRef<number>(0)
  const downOriginRef = useRef<{ x: number; y: number } | null>(null)
  const draggedRef = useRef<boolean>(false)

  // Paint metallic brushed foil texture onto the canvas whenever a fresh card spawns
  useEffect(() => {
    clearedBucketsRef.current = new Set()
    const canvas = canvasRef.current
    if (!canvas || revealed) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const w = 160
    const h = 132
    canvas.width = w
    canvas.height = h

    // Brushed metallic diagonal foil gradient
    const grad = ctx.createLinearGradient(0, 0, w, h)
    grad.addColorStop(0, tier.foilStart)
    grad.addColorStop(0.32, tier.foilMid)
    grad.addColorStop(0.54, tier.foilStart)
    grad.addColorStop(0.78, tier.foilMid)
    grad.addColorStop(1, tier.foilEnd)
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    // Subtle brushed grain lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.lineWidth = 1
    for (let y = 4; y < h; y += 6) {
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(w, y - 4)
      ctx.stroke()
    }

    // Embossed Vault Stamp
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)'
    ctx.lineWidth = 1.6
    ctx.strokeRect(10, 10, w - 20, h - 20)

    ctx.fillStyle = 'rgba(10, 14, 20, 0.62)'
    ctx.font = '900 13px "Inter", system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('SCRATCH', w / 2, h / 2 - 8)
    ctx.font = '800 10px "Inter", system-ui, sans-serif'
    ctx.fillText(`${tier.emblem} #${index + 1}`, w / 2, h / 2 + 12)
  }, [cardId, index, revealed, tier.emblem, tier.foilEnd, tier.foilMid, tier.foilStart])

  const scratchAtClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      if (revealed) return
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      if (
        clientX < rect.left
        || clientX > rect.right
        || clientY < rect.top
        || clientY > rect.bottom
      ) {
        return
      }
      const x = ((clientX - rect.left) / rect.width) * canvas.width
      const y = ((clientY - rect.top) / rect.height) * canvas.height

      ctx.save()
      ctx.globalCompositeOperation = 'destination-out'
      ctx.beginPath()
      ctx.arc(x, y, 28, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()

      const now = performance.now()
      if (now - lastSoundAtRef.current > 95) {
        lastSoundAtRef.current = now
        playSound('chip')
      }

      // Track coarse 4x4 grid coverage buckets -> snap clean reveal at >= 40% scratched
      const col = Math.max(0, Math.min(3, Math.floor((x / canvas.width) * 4)))
      const row = Math.max(0, Math.min(3, Math.floor((y / canvas.height) * 4)))
      clearedBucketsRef.current.add(row * 4 + col)
      if (col > 0) clearedBucketsRef.current.add(row * 4 + (col - 1))
      if (clearedBucketsRef.current.size >= 6) {
        onReveal(index)
      }
    },
    [index, onReveal, revealed],
  )

  useEffect(() => {
    registerScratchFn(index, revealed ? null : scratchAtClientPoint)
    return () => registerScratchFn(index, null)
  }, [index, registerScratchFn, revealed, scratchAtClientPoint])

  return (
    <div
      className={`relative aspect-[1.2/1] w-full overflow-hidden rounded-xl border-2 bg-gradient-to-br transition-all duration-200 select-none ${
        revealed
          ? isWinner && settled
            ? `${symbol.bgClass} scale-[1.02] shadow-[0_0_26px_rgba(253,224,71,0.48)] ring-2 ring-[#fde047]`
            : `${symbol.bgClass} opacity-95`
          : 'border-white/20 bg-[#121923] shadow-inner'
      }`}
    >
      {/* Revealed Prize Layer */}
      <div className="flex h-full w-full flex-col items-center justify-center p-1.5 text-center">
        <span
          className="text-xl font-black leading-none tracking-tight tabular-nums sm:text-2xl"
          style={{
            color: symbol.colorHex,
            textShadow: `0 0 14px ${symbol.colorHex}66`,
          }}
        >
          {symbol.label}
        </span>
        <span className="mt-1 truncate text-[9px] font-extrabold uppercase tracking-wider text-slate-200/85">
          {symbol.tierName}
        </span>
        {revealed && isWinner && settled && (
          <span className="mt-1 inline-flex items-center gap-0.5 rounded-full bg-[#fde047]/20 px-1.5 py-0.5 text-[8.5px] font-black uppercase tracking-wider text-[#fde047]">
            <Sparkles className="h-2.5 w-2.5" />
            MATCH 3
          </span>
        )}
      </div>

      {/* Tactile Metallic Foil Canvas Overlay */}
      <AnimatePresence>
        {!revealed && (
          <motion.div
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.08 }}
            transition={{ duration: 0.22 }}
            className="absolute inset-0"
          >
            <canvas
              ref={canvasRef}
              role="button"
              tabIndex={0}
              aria-label={`Scratch vault tile ${index + 1}`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onReveal(index)
                }
              }}
              onPointerDown={(e) => {
                downOriginRef.current = { x: e.clientX, y: e.clientY }
                draggedRef.current = false
                onPointerScratchStart(index, e.clientX, e.clientY)
                scratchAtClientPoint(e.clientX, e.clientY)
              }}
              onPointerMove={(e) => {
                if (downOriginRef.current) {
                  const dx = e.clientX - downOriginRef.current.x
                  const dy = e.clientY - downOriginRef.current.y
                  if (dx * dx + dy * dy > 100) draggedRef.current = true
                }
              }}
              onClick={() => {
                if (!draggedRef.current) {
                  onReveal(index)
                }
              }}
              className="block h-full w-full cursor-crosshair touch-none"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export function LightningRouletteGame() {
  const wheelRef = useRef<PixiRouletteWheelHandle>(null)
  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveLightningRtp = oddsBoostedRtp(LIGHTNING_BASE_RTP_PCT, oddsMode)
  const effectiveScratchRtp = oddsBoostedRtp(SCRATCH_BASE_RTP_PCT, oddsMode)

  const [arenaMode, setArenaMode] = useState<ArenaMode>('lightning')
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    title: string
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  // Lightning Roulette state
  const [chipValue, setChipValue] = useState<ChipValue>(25)
  const [bets, setBets] = useState<BetMap>({})
  const [betHistoryStack, setBetHistoryStack] = useState<Array<{ key: string; delta: number }>>([])
  const [lastBets, setLastBets] = useState<BetMap>({})
  const [spinPhase, setSpinPhase] = useState<SpinPhase>('idle')
  const [target, setTarget] = useState<RouletteNumber | undefined>()
  const [lightningStrikes, setLightningStrikes] = useState<LightningStrike[]>([])
  const [recentSpins, setRecentSpins] = useState<
    Array<{ id: string; value: number; struckMultiplier: number | null }>
  >([])
  const [hoveredBetKey, setHoveredBetKey] = useState<string | null>(null)
  const [tableMessage, setTableMessage] = useState(
    'Place chips on numbers or outside bets · 1–5 Lightning numbers strike up to 500× every spin!',
  )

  const pendingReceiptRef = useRef<FairnessReceipt | null>(null)
  const activeBetsRef = useRef<BetMap>({})
  const activeStrikesRef = useRef<LightningStrike[]>([])
  const strikeTimerRef = useRef<number | null>(null)

  // Instant Scratch Vault state
  const [selectedTierId, setSelectedTierId] = useState<ScratchTierSpec['id']>('emerald')
  const [scratchCard, setScratchCard] = useState<ScratchCardState | null>(null)
  const [scratchHistory, setScratchHistory] = useState<
    Array<{ id: string; tierName: string; multiplier: number; payout: number; cost: number }>
  >([])
  const [scratchBurstKey, setScratchBurstKey] = useState<number>(0)

  const scratchDraggingRef = useRef<boolean>(false)
  const settledScratchIdsRef = useRef<Set<string>>(new Set())
  const scratchCardRef = useRef<ScratchCardState | null>(null)
  const tileScratchFnsRef = useRef<Map<number, (clientX: number, clientY: number) => void>>(new Map())
  scratchCardRef.current = scratchCard

  const registerScratchFn = useCallback(
    (idx: number, fn: ((clientX: number, clientY: number) => void) | null) => {
      if (fn) tileScratchFnsRef.current.set(idx, fn)
      else tileScratchFnsRef.current.delete(idx)
    },
    [],
  )

  const selectedTier = useMemo(
    () => SCRATCH_TIERS.find((t) => t.id === selectedTierId) ?? SCRATCH_TIERS[1],
    [selectedTierId],
  )

  useEffect(() => {
    const onPointerUp = () => {
      scratchDraggingRef.current = false
    }
    const onPointerMoveGlobal = (e: PointerEvent) => {
      if (!scratchDraggingRef.current) return
      tileScratchFnsRef.current.forEach((fn) => fn(e.clientX, e.clientY))
    }
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('pointermove', onPointerMoveGlobal)
    return () => {
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('pointermove', onPointerMoveGlobal)
      if (strikeTimerRef.current !== null) {
        window.clearTimeout(strikeTimerRef.current)
      }
    }
  }, [])

  const isBusy = spinPhase !== 'idle'
  const totalStake = useMemo(
    () => Object.values(bets).reduce<number>((sum, amount) => sum + (amount ?? 0), 0),
    [bets],
  )
  const coveredOnHover = useMemo(() => getCoveredNumbers(hoveredBetKey), [hoveredBetKey])

  const lightningMap = useMemo(() => {
    const map = new Map<number, LightningStrike>()
    for (const strike of lightningStrikes) map.set(strike.number, strike)
    return map
  }, [lightningStrikes])

  const chooseBet = useCallback(
    (key: string) => {
      if (isBusy) return
      playSound('chip')
      triggerHaptic('tap')
      setBets((current) => ({ ...current, [key]: (current[key] ?? 0) + chipValue }))
      setBetHistoryStack((stack) => [...stack, { key, delta: chipValue }])
      setTableMessage(`Placed ${chipValue} GC on ${labelForKey(key)}`)
    },
    [chipValue, isBusy],
  )

  const clearBets = useCallback(() => {
    if (isBusy) return
    playSound('click')
    triggerHaptic('tap')
    setBets({})
    setBetHistoryStack([])
    setTableMessage('Lightning felt cleared')
  }, [isBusy])

  const undoBet = useCallback(() => {
    if (isBusy) return
    const last = betHistoryStack[betHistoryStack.length - 1]
    if (!last) return
    playSound('click')
    triggerHaptic('tap')
    setBetHistoryStack((stack) => stack.slice(0, -1))
    setBets((current) => {
      const next = { ...current }
      const updated = (next[last.key] ?? 0) - last.delta
      if (updated <= 0) delete next[last.key]
      else next[last.key] = updated
      return next
    })
    setTableMessage(`Removed ${last.delta} GC from ${labelForKey(last.key)}`)
  }, [betHistoryStack, isBusy])

  const repeatBets = useCallback(() => {
    if (isBusy || Object.keys(lastBets).length === 0) return
    playSound('click')
    triggerHaptic('tap')
    setBets({ ...lastBets })
    setBetHistoryStack(Object.entries(lastBets).map(([key, delta]) => ({ key, delta: delta ?? 0 })))
    setTableMessage('Previous positions rebet')
  }, [isBusy, lastBets])

  const doubleBets = useCallback(() => {
    if (isBusy || Object.keys(bets).length === 0) return
    playSound('click')
    triggerHaptic('tap')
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
    setTableMessage('All positions doubled (2×)')
  }, [bets, isBusy])

  const spinLightningWheel = useCallback(() => {
    if (isBusy) return
    const autoPlaced = totalStake <= 0
    const roundBets: BetMap = autoPlaced
      ? Object.keys(lastBets).length > 0
        ? { ...lastBets }
        : { 'number:17': chipValue, red: chipValue }
      : bets
    const roundStake = Object.values(roundBets).reduce<number>((sum, v) => sum + (v ?? 0), 0)

    if (autoPlaced) {
      setBets(roundBets)
    }
    if (!placeStake(roundStake, GAME_SLUG)) {
      setTableMessage('Practice balance does not cover this table stake.')
      playSound('lose')
      return
    }

    // 1. Deterministic spin pocket + 1 to 5 Lightning Strike numbers (50x - 500x)
    const receipt = nextRoll('lightning-roulette:spin')
    const pocketIndex = Math.min(
      EUROPEAN_ROULETTE_NUMBERS.length - 1,
      Math.floor(receipt.roll * EUROPEAN_ROULETTE_NUMBERS.length),
    )
    const selectedPocket = EUROPEAN_ROULETTE_NUMBERS[pocketIndex]

    const strikeCount =
      STRIKE_COUNT_POOL[nextInt('lightning-roulette:strike-count', STRIKE_COUNT_POOL.length)] ?? 3
    const shuffledNumbers = shuffle('lightning-roulette:lucky', EUROPEAN_ROULETTE_NUMBERS)
    const strikes: LightningStrike[] = shuffledNumbers.slice(0, strikeCount).map((num, idx) => ({
      number: num,
      multiplier: pickLightningMultiplier(nextFloat(`lightning-roulette:mult:${idx}`)),
      boltSeed: idx,
    }))

    pendingReceiptRef.current = receipt
    activeBetsRef.current = { ...roundBets }
    activeStrikesRef.current = strikes

    setLastBets({ ...roundBets })
    setTarget(selectedPocket)
    setLightningStrikes(strikes)
    setSpinPhase('striking')
    setTableMessage(
      `⚡ LIGHTNING STRIKE! ${strikes.map((s) => `#${s.number} (${s.multiplier}×)`).join(' · ')}`,
    )
    playSound('thunder')
    triggerHaptic('spinKick')
    triggerHaptic('teasePulse')

    // Phase 2: Launch wheel spin right after dramatic lightning flash
    const strikeDurationMs = turboMode ? 280 : reducedMotion ? 320 : 920
    if (strikeTimerRef.current !== null) window.clearTimeout(strikeTimerRef.current)
    strikeTimerRef.current = window.setTimeout(() => {
      strikeTimerRef.current = null
      setSpinPhase('spinning')
      playSound('spin')
      wheelRef.current?.spin(selectedPocket)
    }, strikeDurationMs)
  }, [bets, chipValue, isBusy, lastBets, placeStake, reducedMotion, totalStake, turboMode])

  const onWheelComplete = useCallback(
    (number: RouletteNumber) => {
      setSpinPhase('idle')
      const receipt = pendingReceiptRef.current
      const roundBets = activeBetsRef.current
      const strikes = activeStrikesRef.current

      const strikeLookup = new Map<number, number>()
      strikes.forEach((s) => strikeLookup.set(s.number, s.multiplier))
      const landedStrikeMult = strikeLookup.get(number) ?? null

      setRecentSpins((prev) =>
        [{ id: `lspin-${Date.now()}-${number}`, value: number, struckMultiplier: landedStrikeMult }, ...prev].slice(
          0,
          16,
        ),
      )

      const stake = Object.values(roundBets).reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
      let payout = 0
      let hitLightningStraight = false

      Object.entries(roundBets).forEach(([key, amount]) => {
        const evalRes = lightningWinningMultiplier(key, number, strikeLookup)
        if (evalRes.multiplier > 0) {
          if (evalRes.struck) hitLightningStraight = true
          const effMult = oddsPayoutMultiplier(evalRes.multiplier, 0.971, oddsMode)
          payout = round2(payout + (amount ?? 0) * effMult)
        }
      })

      creditReturn(payout, GAME_SLUG, {
        mode: 'lightning',
        number,
        struckMultiplier: landedStrikeMult,
        hitLightningStraight,
        nonce: receipt?.nonce,
      })

      const roundMultiplier = stake > 0 ? round2(payout / stake) : 0
      if (payout > 0) {
        if ((hitLightningStraight && (landedStrikeMult ?? 0) >= 50) || roundMultiplier >= 15) {
          setCutIn({
            id: `lr-win-${Date.now()}-${number}`,
            badge: hitLightningStraight ? 'LIGHTNING STRIKE' : 'ROULETTE BIG HIT',
            title: hitLightningStraight ? `⚡ ${landedStrikeMult}× STRIKE!` : `${roundMultiplier.toFixed(1)}× WIN!`,
            subtitle: `Pocket #${number} · +${formatCredits(payout)}`,
            mascotSrc: '/assets/games/hosts/host-roulette-win.webp',
            accentHex: '#38bdf8',
            secondaryHex: '#facc15',
          })
        }
        if (hitLightningStraight || roundMultiplier >= getBigWinThreshold('roulette')) {
          setBigWin({
            amount: payout,
            multiplier: roundMultiplier,
            title: hitLightningStraight ? `⚡ ${landedStrikeMult}× Lightning Hit!` : 'Lightning Roulette',
            hitContext: hitLightningStraight
              ? `${landedStrikeMult}× LIGHTNING STRIKE · POCKET #${number}`
              : `POCKET #${number} · ${roundMultiplier.toFixed(2)}×`,
            hitSubdetail: hitLightningStraight
              ? `Straight-Up Lightning Hit · Stake ${formatCredits(stake)} → ${formatCredits(payout)}`
              : `Stake ${formatCredits(stake)} → Returned ${formatCredits(payout)}`,
          })
          playSound('bigwin')
          triggerHaptic('bigWin')
        } else {
          playSound('win')
          triggerHaptic('win')
        }
        setTableMessage(
          hitLightningStraight
            ? `⚡ LIGHTNING STRIKE #${number} (${landedStrikeMult}×)! Returned ${formatCredits(payout)}`
            : `Pocket #${number} · Returned ${formatCredits(payout)} (${formatMultiplier(roundMultiplier)})`,
        )
      } else {
        playSound('lose')
        setTableMessage(
          landedStrikeMult
            ? `Pocket #${number} (⚡${landedStrikeMult}×) · No winning position`
            : `Pocket #${number} · No winning position`,
        )
      }

      const result: BetResult = {
        id: `lroulette-${Date.now()}-${number}`,
        game: GAME_SLUG,
        stake,
        payout,
        net: round2(payout - stake),
        multiplier: roundMultiplier,
        won: payout > 0,
        nonce: receipt?.nonce,
        roll: receipt?.roll,
        fairness: receipt ?? undefined,
        createdAt: Date.now(),
        meta: { mode: 'lightning', number, struckMultiplier: landedStrikeMult },
      }
      setResults((prev) => [result, ...prev].slice(0, 10))
      setBets({})
      setBetHistoryStack([])
      activeBetsRef.current = {}
      pendingReceiptRef.current = null
    },
    [creditReturn, oddsMode],
  )

  // Instant Scratch Vault handlers (strict-mode idempotent settlement)
  const settleScratchCard = useCallback(
    (card: ScratchCardState) => {
      if (card.settled || settledScratchIdsRef.current.has(card.id)) return
      settledScratchIdsRef.current.add(card.id)
      const tier = SCRATCH_TIERS.find((t) => t.id === card.tierId) ?? SCRATCH_TIERS[1]
      const winMult = card.winningMultiplier
      const effMult = winMult ? oddsPayoutMultiplier(winMult, 0.96, oddsMode) : 0
      const payout = winMult ? round2(card.cost * effMult) : 0

      creditReturn(payout, GAME_SLUG, {
        mode: 'scratch',
        tier: card.tierId,
        winningMultiplier: winMult ?? 0,
        nonce: card.receipt.nonce,
      })

      if (payout > 0) {
        setScratchBurstKey(Date.now())
        if (effMult >= 15) {
          setCutIn({
            id: `lr-scratch-${card.id}`,
            badge: 'VAULT SCRATCH HIT',
            title: `${effMult.toFixed(0)}× MATCH 3!`,
            subtitle: `${tier.name} · +${formatCredits(payout)}`,
            mascotSrc: '/assets/games/hosts/host-roulette-win.webp',
            accentHex: '#fde047',
            secondaryHex: '#00e701',
          })
        }
        if (effMult >= 5) {
          setBigWin({
            amount: payout,
            multiplier: effMult,
            title: `${tier.name} Scratch Jackpot`,
            hitContext: `${tier.name.toUpperCase()} SCRATCH · ${effMult.toFixed(1)}×`,
            hitSubdetail: `Card Cost ${formatCredits(card.cost)} → Returned ${formatCredits(payout)}`,
          })
          playSound('bigwin')
          triggerHaptic('bigWin')
        } else {
          playSound('win')
          triggerHaptic('win')
        }
      } else {
        playSound('lose')
      }

      setScratchCard((prev) => (prev && prev.id === card.id ? { ...prev, settled: true, payout } : prev))
      setScratchHistory((prev) =>
        [
          {
            id: card.id,
            tierName: tier.name,
            multiplier: effMult,
            payout,
            cost: card.cost,
          },
          ...prev,
        ].slice(0, 10),
      )

      const result: BetResult = {
        id: card.id,
        game: GAME_SLUG,
        stake: card.cost,
        payout,
        net: round2(payout - card.cost),
        multiplier: effMult,
        won: payout > 0,
        nonce: card.receipt.nonce,
        roll: card.receipt.roll,
        fairness: card.receipt,
        createdAt: Date.now(),
        meta: { mode: 'scratch', tier: card.tierId, matchedMultiplier: winMult ?? 0 },
      }
      setResults((prev) => [result, ...prev].slice(0, 10))
    },
    [creditReturn, oddsMode],
  )

  useEffect(() => {
    if (!scratchCard || scratchCard.settled) return
    if (!scratchCard.revealed.every(Boolean)) return
    const timer = window.setTimeout(() => {
      settleScratchCard(scratchCard)
    }, 80)
    return () => window.clearTimeout(timer)
  }, [scratchCard, settleScratchCard])

  const buyScratchCard = useCallback(
    (tier: ScratchTierSpec) => {
      if (scratchCard && !scratchCard.settled) return
      if (!placeStake(tier.cost, GAME_SLUG)) {
        playSound('lose')
        return
      }
      playSound('card')
      triggerHaptic('spinKick')
      const nextCard = generateDeterministicScratchCard(tier, oddsMode)
      setSelectedTierId(tier.id)
      setScratchCard(nextCard)
    },
    [oddsMode, placeStake, scratchCard],
  )

  const revealScratchCell = useCallback((index: number) => {
    const live = scratchCardRef.current
    if (!live || live.revealed[index]) return
    playSound('minesReveal')
    setScratchCard((current) => {
      if (!current || current.revealed[index]) return current
      const nextRevealed = [...current.revealed]
      nextRevealed[index] = true
      return { ...current, revealed: nextRevealed }
    })
  }, [])

  const revealAllScratchCells = useCallback(() => {
    playSound('drop')
    setScratchCard((current) => {
      if (!current || current.settled) return current
      return { ...current, revealed: current.revealed.map(() => true) }
    })
  }, [])

  // Live2D Host mood calculation
  const { hostMood, hostCallout } = useMemo<{
    hostMood: TableHostMood
    hostCallout: string | null
  }>(() => {
    if (spinPhase === 'striking') {
      return { hostMood: 'bigwin', hostCallout: '⚡ LIGHTNING STRIKE!' }
    }
    if (spinPhase === 'spinning') {
      return { hostMood: 'tension', hostCallout: 'BALL IN MOTION…' }
    }
    const latest = results[0]
    if (latest && latest.meta?.mode === 'lightning') {
      const landed = typeof latest.meta?.number === 'number' ? latest.meta.number : null
      const struck = typeof latest.meta?.struckMultiplier === 'number' ? latest.meta.struckMultiplier : null
      if (latest.won && (latest.multiplier >= 30 || struck)) {
        return {
          hostMood: 'bigwin',
          hostCallout: struck ? `⚡ #${landed} · ${struck}× HIT!` : `STRAIGHT #${landed}!`,
        }
      }
      if (latest.won) {
        return { hostMood: 'win', hostCallout: `HIT #${landed} · ${formatMultiplier(latest.multiplier)}` }
      }
      return { hostMood: 'bust', hostCallout: landed !== null ? `POCKET #${landed}` : 'SPIN AGAIN!' }
    }
    if (totalStake > 0) {
      return { hostMood: 'deal', hostCallout: 'STRIKES ARMED!' }
    }
    return { hostMood: 'idle', hostCallout: null }
  }, [results, spinPhase, totalStake])

  const lastWinner = spinPhase === 'idle' && recentSpins[0] ? recentSpins[0].value : null
  const revealedCount = scratchCard ? scratchCard.revealed.filter(Boolean).length : 0

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (arenaMode === 'lightning') {
      if (!isBusy) spinLightningWheel()
      return
    }
    if (scratchCard && !scratchCard.settled) {
      revealAllScratchCells()
      return
    }
    buyScratchCard(selectedTier)
  }, Boolean(bigWin) || (arenaMode === 'lightning' ? !isBusy : true))

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={isBusy || Boolean(scratchCard && !scratchCard.settled)}
      results={results}
      turboMode={turboMode}
    >
      <div className="mx-auto flex w-full min-w-0 max-w-[1380px] flex-col gap-2.5 overflow-x-clip md:gap-3.5">
        {/* TOP MODE SWITCHER BAR: ⚡ Lightning Roulette (500×) | 🎫 Instant Scratch Vault (1,000×) */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-1.5 shadow-lg md:p-2">
          <div
            role="tablist"
            aria-label="Lightning Roulette and Instant Scratch Vault modes"
            className="grid w-full grid-cols-1 gap-1.5 sm:inline-grid sm:w-auto sm:grid-cols-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={arenaMode === 'lightning'}
              disabled={isBusy}
              onClick={() => {
                playSound('click')
                setArenaMode('lightning')
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-black tracking-wide transition disabled:opacity-50 ${
                arenaMode === 'lightning'
                  ? 'border-cyan-400/75 bg-gradient-to-r from-cyan-500/22 via-amber-400/18 to-cyan-500/20 text-white shadow-[0_0_22px_rgba(34,211,238,0.28)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              <Zap className="h-4 w-4 text-amber-300" />
              <span>⚡ Lightning Roulette (500×)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={arenaMode === 'scratch'}
              disabled={isBusy}
              onClick={() => {
                playSound('click')
                setArenaMode('scratch')
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-black tracking-wide transition disabled:opacity-50 ${
                arenaMode === 'scratch'
                  ? 'border-[#00e701]/75 bg-gradient-to-r from-[#00e701]/22 via-amber-400/16 to-[#00e701]/18 text-white shadow-[0_0_22px_rgba(0,231,1,0.26)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              <Ticket className="h-4 w-4 text-[#00e701]" />
              <span>🎫 Instant Scratch Vault (1,000×)</span>
            </button>
          </div>

          <div className="flex items-center gap-2 px-1 text-[11px] font-bold">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[10px]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
              <span className="text-[var(--text-muted)]">{oddsCfg.shortLabel}:</span>
              <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
                {(arenaMode === 'lightning' ? effectiveLightningRtp : effectiveScratchRtp).toFixed(1)}% RTP
              </span>
            </span>
          </div>
        </div>

        {/* ================================================================
            MODE 1: ⚡ LIGHTNING ROULETTE (50× – 500× STRIKES)
           ================================================================ */}
        {arenaMode === 'lightning' ? (
          <div className="grid min-w-0 gap-3.5 xl:grid-cols-[296px_minmax(0,1fr)] xl:items-start">
            {/* LEFT CONTROL RAIL (order-2 on mobile so wheel + felt stay stage-first) */}
            <section
              aria-label="Lightning Roulette chip and spin controls"
              className="order-2 flex min-w-0 flex-col gap-3 rounded-2xl border border-cyan-400/25 bg-[var(--bg-surface)] p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.42)] xl:order-1"
            >
              {/* Clay Chip Selector */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-bold text-[var(--text-secondary)]">Clay Chip Value</span>
                  <span className="font-black text-[#fde047] tabular-nums">{chipValue} GC</span>
                </div>
                <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Roulette chip denominations">
                  {CHIP_VALUES.map((val) => {
                    const tone = CHIP_STYLE[val]
                    const active = chipValue === val
                    return (
                      <button
                        key={val}
                        type="button"
                        disabled={isBusy}
                        aria-pressed={active}
                        onClick={() => {
                          setChipValue(val)
                          playSound('click')
                          triggerHaptic('tap')
                        }}
                        className={`relative grid aspect-square place-items-center rounded-full transition tabular-nums disabled:opacity-45 ${
                          active
                            ? '-translate-y-0.5 scale-105 ring-2 ring-[#fde047] ring-offset-2 ring-offset-[var(--bg-surface)]'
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

              {/* Undo / Clear / Rebet / 2x */}
              <div className="grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={undoBet}
                  disabled={isBusy || Object.keys(bets).length === 0}
                  className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[10px] font-bold text-[var(--text-secondary)] hover:text-white disabled:opacity-35"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  onClick={clearBets}
                  disabled={isBusy || Object.keys(bets).length === 0}
                  className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[10px] font-bold text-[var(--text-secondary)] hover:text-white disabled:opacity-35"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
                <button
                  type="button"
                  onClick={repeatBets}
                  disabled={isBusy || Object.keys(lastBets).length === 0}
                  className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[10px] font-bold text-[var(--text-secondary)] hover:text-white disabled:opacity-35"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Rebet</span>
                </button>
                <button
                  type="button"
                  onClick={doubleBets}
                  disabled={isBusy || Object.keys(bets).length === 0}
                  className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-[11px] font-black text-[var(--text-secondary)] hover:text-white disabled:opacity-35"
                >
                  <span>2×</span>
                  <span className="text-[9px] font-semibold opacity-75">Double</span>
                </button>
              </div>

              {/* Stake Readout */}
              <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-muted)]">Table Stake</span>
                  <span className="font-black text-[var(--accent-primary)] tabular-nums">
                    {formatCredits(totalStake)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-muted)]">Practice Balance</span>
                  <span className="font-bold text-white tabular-nums">{formatCredits(balance)}</span>
                </div>
              </div>

              {/* Primary Electric Spin CTA */}
              <motion.button
                type="button"
                disabled={isBusy}
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                onClick={spinLightningWheel}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#34d399] to-[#22d3ee] px-4 py-3 text-sm font-black uppercase tracking-wide text-[#041812] shadow-[0_6px_26px_rgba(34,211,238,0.34)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Zap className="h-4 w-4 fill-current" />
                <span>
                  {spinPhase === 'striking'
                    ? '⚡ STRIKING NUMBERS…'
                    : spinPhase === 'spinning'
                      ? 'WHEEL SPINNING…'
                      : 'SPIN LIGHTNING WHEEL'}
                </span>
              </motion.button>

              {/* Lightning Ruleset Quick Reference */}
              <div className="space-y-1.5 rounded-xl border border-amber-400/30 bg-[#141720] p-2.5 text-[10.5px]">
                <div className="flex items-center gap-1.5 font-black uppercase tracking-wider text-amber-300">
                  <Zap className="h-3.5 w-3.5" />
                  <span>Lightning Ruleset</span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span>Lightning Straight-Up</span>
                  <strong className="font-black text-cyan-300 tabular-nums">50× – 500×</strong>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span>Standard Straight-Up</span>
                  <strong className="font-black text-white tabular-nums">30×</strong>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span>Dozens / Columns</span>
                  <strong className="font-black text-white tabular-nums">3×</strong>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span>Red / Black / Even / Odd</span>
                  <strong className="font-black text-white tabular-nums">2×</strong>
                </div>
              </div>
            </section>

            {/* RIGHT STAGE: Lightning Status + Wheel + Live2D Host + Electrified European Felt */}
            <div className="order-1 flex min-w-0 flex-col gap-3 xl:order-2">
              {/* Top Recent Spins + Active Lightning Strikes Bar */}
              <div className="flex flex-col gap-2 rounded-2xl border border-cyan-400/30 bg-[#0b1522]/92 px-3.5 py-2.5 shadow-inner">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-cyan-100">{tableMessage}</span>
                  <div
                    aria-label="Recent lightning roulette results"
                    className="no-scrollbar flex items-center gap-1.5 overflow-x-auto"
                  >
                    {recentSpins.length === 0 ? (
                      <span className="text-[11px] font-semibold text-slate-400">
                        Recent spins appear here
                      </span>
                    ) : (
                      recentSpins.slice(0, 12).map((item, idx) => {
                        const isZero = item.value === 0
                        const isRed = RED_NUMBERS.has(item.value)
                        return (
                          <span
                            key={item.id}
                            className={`relative grid h-7 min-w-[28px] shrink-0 place-items-center rounded-md px-1.5 text-xs font-black tabular-nums ${
                              isZero
                                ? 'bg-[#00a84f] text-white'
                                : isRed
                                  ? 'bg-[#c81e3a] text-white'
                                  : 'border border-slate-600 bg-[#15202d] text-white'
                            } ${idx === 0 ? 'ring-2 ring-cyan-300' : ''}`}
                          >
                            {item.value}
                            {item.struckMultiplier && (
                              <span className="absolute -right-1 -top-1 rounded bg-amber-400 px-0.5 text-[7px] font-black text-black">
                                ⚡
                              </span>
                            )}
                          </span>
                        )
                      })
                    )}
                  </div>
                </div>

                {/* Active Struck Lucky Numbers Display */}
                <div className="flex flex-wrap items-center gap-1.5 border-t border-cyan-400/15 pt-2">
                  <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-300">
                    <Zap className="h-3 w-3" />
                    Active Strikes:
                  </span>
                  {lightningStrikes.length === 0 ? (
                    <span className="text-[11px] font-semibold text-slate-400">
                      Spin to strike 1–5 lucky numbers with 50×–500× multipliers
                    </span>
                  ) : (
                    lightningStrikes.map((strike) => (
                      <motion.span
                        key={`${strike.number}-${strike.multiplier}`}
                        initial={reducedMotion ? { opacity: 1 } : { scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        className="inline-flex items-center gap-1 rounded-full border border-amber-300/70 bg-gradient-to-r from-cyan-500/25 via-amber-400/25 to-yellow-400/25 px-2.5 py-0.5 text-[11px] font-black text-amber-100 shadow-[0_0_14px_rgba(251,191,36,0.35)] tabular-nums"
                      >
                        <span className="text-cyan-200">#{strike.number}</span>
                        <span>⚡{strike.multiplier}×</span>
                      </motion.span>
                    ))
                  )}
                </div>
              </div>

              {/* Split Stage: Wheel Showcase + Live2D Host & Electrified Betting Felt */}
              <div className="grid min-w-0 gap-3.5 2xl:grid-cols-[270px_minmax(0,1fr)] 2xl:items-center">
                {/* Wheel + Compact Live2D Host */}
                <div
                  className={`relative flex flex-col items-center justify-center gap-2.5 overflow-hidden rounded-2xl border-2 p-3 transition-all duration-300 ${
                    spinPhase === 'striking'
                      ? 'border-cyan-300 bg-[radial-gradient(circle_at_50%_30%,#10334d_0%,#0c111d_76%)] shadow-[0_0_40px_rgba(34,211,238,0.45)]'
                      : 'border-amber-400/45 bg-[radial-gradient(circle_at_50%_40%,#1d1729_0%,#0c1018_80%)] shadow-[0_16px_38px_rgba(0,0,0,0.55)]'
                  }`}
                >
                  <Live2DTableHost
                    hostId="roulette"
                    mood={hostMood}
                    callout={hostCallout}
                    compact
                    className="w-full"
                  />

                  <div className="relative flex w-full items-center justify-center">
                    <PixiRouletteWheel
                      ref={wheelRef}
                      target={target}
                      turbo={turboMode}
                      onComplete={onWheelComplete}
                      size={240}
                    />

                    {/* Animated Electric Cyan/Gold SVG Lightning Overlay during Strike Phase */}
                    <AnimatePresence>
                      {spinPhase === 'striking' && (
                        <motion.svg
                          key="wheel-lightning-svg"
                          viewBox="0 0 240 240"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: [0, 1, 0.35, 1, 0] }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: turboMode ? 0.25 : 0.8 }}
                          className="pointer-events-none absolute inset-0 z-20 h-full w-full"
                          aria-hidden="true"
                        >
                          <path
                            d="M 122 4 L 94 74 L 128 84 L 84 166 L 118 158 L 96 232"
                            fill="none"
                            stroke="#fde047"
                            strokeWidth="4.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <path
                            d="M 122 4 L 94 74 L 128 84 L 84 166 L 118 158 L 96 232"
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <path
                            d="M 188 18 L 152 88 L 178 96 L 138 178"
                            fill="none"
                            stroke="#22d3ee"
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </motion.svg>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* Electrified 0-36 European Betting Felt */}
                <div className="relative overflow-hidden rounded-2xl border-2 border-amber-400/45 bg-[radial-gradient(ellipse_at_50%_15%,#112a3d_0%,#0b1e2c_58%,#07131d_100%)] p-3 shadow-[inset_0_0_46px_rgba(0,0,0,0.55)] sm:p-4">
                  {/* Animated Overhead SVG Lightning Strike Bolts across the Felt */}
                  <AnimatePresence>
                    {spinPhase === 'striking' && (
                      <motion.svg
                        key="felt-lightning-overlay"
                        viewBox="0 0 600 220"
                        preserveAspectRatio="none"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: [0, 1, 0.4, 1, 0] }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: turboMode ? 0.28 : 0.88 }}
                        className="pointer-events-none absolute inset-0 z-30 h-full w-full"
                        aria-hidden="true"
                      >
                        {lightningStrikes.map((strike, idx) => {
                          const xStart = 80 + idx * 108
                          return (
                            <g key={`bolt-${strike.number}`}>
                              <path
                                d={`M ${xStart} 0 L ${xStart - 22} 66 L ${xStart + 14} 78 L ${xStart - 18} 152 L ${xStart + 6} 160 L ${xStart - 8} 214`}
                                fill="none"
                                stroke="#fde047"
                                strokeWidth="5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                opacity="0.95"
                              />
                              <path
                                d={`M ${xStart} 0 L ${xStart - 22} 66 L ${xStart + 14} 78 L ${xStart - 18} 152 L ${xStart + 6} 160 L ${xStart - 8} 214`}
                                fill="none"
                                stroke="#38bdf8"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </g>
                          )
                        })}
                      </motion.svg>
                    )}
                  </AnimatePresence>

                  {/* Scrollable inner felt container so mobile 390px stays 0px page overflow */}
                  <div className="overflow-x-auto pb-1 pt-2">
                    <div className="min-w-[460px] space-y-1.5">
                      <div className="grid grid-cols-[42px_repeat(12,minmax(0,1fr))_42px] grid-rows-3 gap-1">
                        {/* Zero Tile */}
                        {(() => {
                          const zeroStrike = lightningMap.get(0)
                          return (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => chooseBet('number:0')}
                              onMouseEnter={() => setHoveredBetKey('number:0')}
                              onMouseLeave={() => setHoveredBetKey(null)}
                              className={`relative row-span-3 flex flex-col items-center justify-center rounded-l-xl rounded-r-md border text-base font-black text-white transition disabled:cursor-not-allowed ${
                                zeroStrike
                                  ? 'border-amber-300 bg-gradient-to-b from-cyan-500/80 via-[#00a84f] to-[#044d2a] shadow-[0_0_24px_rgba(253,224,71,0.7)]'
                                  : 'border-amber-300/60 bg-gradient-to-b from-[#00bc58] to-[#007a38] hover:brightness-115'
                              } ${coveredOnHover.has(0) ? 'ring-2 ring-[#fde047]' : ''} ${
                                lastWinner === 0 ? 'ring-2 ring-cyan-300 shadow-[0_0_26px_rgba(34,211,238,0.8)]' : ''
                              }`}
                            >
                              <span>0</span>
                              {zeroStrike && (
                                <span className="pointer-events-none absolute -top-1.5 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded bg-gradient-to-r from-[#fde047] to-[#67e8f9] px-1 py-0.5 text-[8.5px] font-black leading-none text-[#06111c] shadow-[0_2px_8px_rgba(253,224,71,0.75)]">
                                  ⚡{zeroStrike.multiplier}×
                                </span>
                              )}
                              {bets['number:0'] ? <PlacedClayChipStack amount={bets['number:0']!} /> : null}
                            </button>
                          )
                        })()}

                        {/* 3 Rows x 12 Columns + 2:1 Columns */}
                        {BOARD_ROWS.map((row, rowIdx) => {
                          const colKey = COLUMN_ROW_KEYS[rowIdx]
                          return (
                            <div key={`lrow-${rowIdx}`} className="contents">
                              {row.map((num) => {
                                const key = `number:${num}`
                                const isRed = RED_NUMBERS.has(num)
                                const isLit = coveredOnHover.has(num)
                                const isWinner = lastWinner === num
                                const strike = lightningMap.get(num)
                                const placedAmount = bets[key]

                                return (
                                  <button
                                    key={num}
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => chooseBet(key)}
                                    onMouseEnter={() => setHoveredBetKey(key)}
                                    onMouseLeave={() => setHoveredBetKey(null)}
                                    className={`relative flex h-12 flex-col items-center justify-center rounded-md border text-[13px] font-black text-white transition duration-150 tabular-nums disabled:cursor-not-allowed ${
                                      strike
                                        ? 'border-[#fde047] bg-gradient-to-b from-amber-500/45 via-cyan-600/35 to-[#101c2a] shadow-[0_0_20px_rgba(253,224,71,0.58),inset_0_0_12px_rgba(56,189,248,0.45)]'
                                        : isRed
                                          ? 'border-amber-200/45 bg-gradient-to-b from-[#d92644] to-[#981228]'
                                          : 'border-slate-500/45 bg-gradient-to-b from-[#233242] to-[#131d27]'
                                    } ${isLit ? '-translate-y-[1px] brightness-125 ring-2 ring-[#fde047]' : 'hover:brightness-115'} ${
                                      isWinner ? 'ring-2 ring-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.75)]' : ''
                                    }`}
                                  >
                                    <span className={strike ? 'leading-none' : ''}>{num}</span>
                                    {strike && (
                                      <span className="pointer-events-none absolute -top-1.5 right-0.5 z-30 rounded bg-gradient-to-r from-[#fde047] to-[#67e8f9] px-1 py-[1px] text-[8px] font-black leading-none text-[#06111c] shadow-[0_2px_8px_rgba(253,224,71,0.75)]">
                                        ⚡{strike.multiplier}×
                                      </span>
                                    )}
                                    {placedAmount ? <PlacedClayChipStack amount={placedAmount} /> : null}
                                  </button>
                                )
                              })}

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => chooseBet(colKey)}
                                onMouseEnter={() => setHoveredBetKey(colKey)}
                                onMouseLeave={() => setHoveredBetKey(null)}
                                className={`relative flex h-12 items-center justify-center rounded-md border text-xs font-extrabold transition disabled:cursor-not-allowed ${
                                  hoveredBetKey === colKey
                                    ? 'border-[#fde047] bg-cyan-900/60 text-white'
                                    : 'border-amber-300/35 bg-[#0e2638] text-amber-100 hover:bg-[#143750]'
                                }`}
                              >
                                2:1
                                {bets[colKey] ? <PlacedClayChipStack amount={bets[colKey]!} /> : null}
                              </button>
                            </div>
                          )
                        })}
                      </div>

                      {/* Dozens */}
                      <div className="grid grid-cols-[42px_1fr_42px] gap-1">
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
                              disabled={isBusy}
                              onClick={() => chooseBet(key)}
                              onMouseEnter={() => setHoveredBetKey(key)}
                              onMouseLeave={() => setHoveredBetKey(null)}
                              className={`relative flex h-10 items-center justify-center rounded-md border text-xs font-extrabold transition disabled:cursor-not-allowed ${
                                hoveredBetKey === key
                                  ? 'border-[#fde047] bg-cyan-900/60 text-white'
                                  : 'border-amber-300/35 bg-[#0e2638] text-amber-100 hover:bg-[#143750]'
                              }`}
                            >
                              {label}
                              {bets[key] ? <PlacedClayChipStack amount={bets[key]!} /> : null}
                            </button>
                          ))}
                        </div>
                        <div />
                      </div>

                      {/* Even-Money Outside Bets */}
                      <div className="grid grid-cols-[42px_1fr_42px] gap-1">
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
                            const toneClass =
                              item.tone === 'red'
                                ? 'border-amber-200/50 bg-gradient-to-b from-[#d92644] to-[#981228] text-white'
                                : item.tone === 'black'
                                  ? 'border-slate-500/50 bg-gradient-to-b from-[#233242] to-[#131d27] text-white'
                                  : 'border-amber-300/35 bg-[#0e2638] text-amber-100 hover:bg-[#143750]'
                            return (
                              <button
                                key={item.key}
                                type="button"
                                disabled={isBusy}
                                onClick={() => chooseBet(item.key)}
                                onMouseEnter={() => setHoveredBetKey(item.key)}
                                onMouseLeave={() => setHoveredBetKey(null)}
                                className={`relative flex h-10 items-center justify-center rounded-md border text-[11px] font-black tracking-wide transition disabled:cursor-not-allowed ${toneClass} ${
                                  isHovered ? 'brightness-125 ring-2 ring-[#fde047]' : 'hover:brightness-110'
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
          </div>
        ) : (
          /* ================================================================
             MODE 2: 🎫 INSTANT SCRATCH VAULT (UP TO 1,000×)
             ================================================================ */
          <div className="grid min-w-0 gap-4 lg:grid-cols-[330px_minmax(0,1fr)] lg:items-start">
            {/* LEFT: 3 Vault Tier Picker + Paytable */}
            <section
              aria-label="Instant Scratch Vault tiers"
              className="order-2 flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3.5 shadow-xl lg:order-1"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-white">
                  Choose Practice Vault Tier
                </span>
                <span className="text-[11px] font-bold text-[var(--accent-primary)] tabular-nums">
                  {formatCredits(balance)}
                </span>
              </div>

              <div className="space-y-2">
                {SCRATCH_TIERS.map((tier) => {
                  const selected = tier.id === selectedTierId
                  const cardLocked = Boolean(scratchCard && !scratchCard.settled)
                  const canAfford = balance >= tier.cost
                  return (
                    <button
                      key={tier.id}
                      type="button"
                      disabled={cardLocked}
                      onClick={() => {
                        playSound('click')
                        setSelectedTierId(tier.id)
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left transition disabled:opacity-55 ${
                        selected
                          ? `${tier.borderClass} bg-[var(--bg-panel)] shadow-[0_0_20px_rgba(0,0,0,0.38)]`
                          : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 hover:border-white/30'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Crown className="h-3.5 w-3.5 shrink-0" style={{ color: tier.accentHex }} />
                          <span className="truncate text-xs font-black text-white">{tier.name}</span>
                        </div>
                        <span className="mt-0.5 block text-[10.5px] font-semibold text-[var(--text-muted)]">
                          {tier.subtitle} · Match 3 up to 1,000×
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-black tabular-nums ${
                          canAfford
                            ? 'bg-white/10 text-white'
                            : 'bg-[#f43f5e]/15 text-[#fda4af]'
                        }`}
                      >
                        {tier.cost.toLocaleString('en-US')} GC
                      </span>
                    </button>
                  )
                })}
              </div>

              {/* Buy or Reveal All CTA */}
              {scratchCard && !scratchCard.settled ? (
                <motion.button
                  type="button"
                  whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                  onClick={revealAllScratchCells}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#fde047] to-[#f59e0b] px-4 py-3 text-sm font-black uppercase tracking-wide text-[#1a1002] shadow-[0_6px_24px_rgba(250,204,21,0.34)] transition hover:brightness-110"
                >
                  <Eye className="h-4 w-4" />
                  <span>Reveal All ({9 - revealedCount} Left)</span>
                </motion.button>
              ) : (
                <motion.button
                  type="button"
                  disabled={balance < selectedTier.cost}
                  whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                  onClick={() => buyScratchCard(selectedTier)}
                  className="stake-cta-primary flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black uppercase tracking-wide"
                >
                  <Ticket className="h-4 w-4" />
                  <span>
                    {scratchCard ? 'New Scratcher' : 'Buy Scratcher'} · {selectedTier.cost.toLocaleString('en-US')} GC
                  </span>
                </motion.button>
              )}

              {/* 3-of-a-Kind Multiplier Paytable */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3">
                <div className="mb-2 flex items-center justify-between text-[10.5px] font-black uppercase tracking-wider text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <Gem className="h-3.5 w-3.5 text-amber-300" />
                    Match 3 Paytable
                  </span>
                  <span className="text-[var(--accent-primary)]">Max 1,000×</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {SCRATCH_SYMBOLS.map((sym) => (
                    <div
                      key={sym.multiplier}
                      className="flex items-center justify-between rounded-lg border border-white/5 bg-[var(--bg-panel)] px-2 py-1 tabular-nums"
                    >
                      <span className="font-black" style={{ color: sym.colorHex }}>
                        {sym.label}
                      </span>
                      <span className="text-[10px] font-bold text-slate-300">
                        {formatCredits(round2(selectedTier.cost * oddsPayoutMultiplier(sym.multiplier, 0.96, oddsMode)))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* RIGHT: Tactile Metallic Foil 3×3 Scratch Vault Stage */}
            <div className="order-1 flex min-w-0 flex-col gap-3 lg:order-2">
              <div
                className={`relative overflow-hidden rounded-2xl border-2 bg-[radial-gradient(ellipse_at_50%_0%,rgba(245,207,107,0.16),rgba(13,17,23,0.96)_68%)] p-4 shadow-[0_18px_42px_rgba(0,0,0,0.52)] sm:p-5 ${selectedTier.borderClass}`}
              >
                {/* Glittering Particle Burst Overlay on Scratch Win */}
                <AnimatePresence>
                  {scratchBurstKey > 0 && scratchCard?.settled && scratchCard.payout > 0 && !reducedMotion && (
                    <motion.div
                      key={scratchBurstKey}
                      initial={{ opacity: 1 }}
                      animate={{ opacity: 0 }}
                      transition={{ duration: 1.4, ease: 'easeOut' }}
                      className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
                      aria-hidden="true"
                    >
                      {Array.from({ length: 18 }).map((_, idx) => {
                        const angle = (idx / 18) * Math.PI * 2
                        const dist = 70 + (idx % 4) * 38
                        return (
                          <motion.span
                            key={`glitter-${idx}`}
                            initial={{ x: '50%', y: '50%', scale: 0.4, opacity: 1 }}
                            animate={{
                              x: `calc(50% + ${Math.round(Math.cos(angle) * dist)}px)`,
                              y: `calc(50% + ${Math.round(Math.sin(angle) * dist)}px)`,
                              scale: [0.5, 1.35, 0],
                              opacity: [1, 1, 0],
                            }}
                            transition={{ duration: 0.95 + (idx % 3) * 0.14, ease: 'easeOut' }}
                            className="absolute left-0 top-0 h-2.5 w-2.5 rounded-full"
                            style={{
                              backgroundColor: idx % 2 === 0 ? '#fde047' : '#00e701',
                              boxShadow: `0 0 10px ${idx % 2 === 0 ? '#fde047' : '#00e701'}`,
                            }}
                          />
                        )
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Card Header */}
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest"
                        style={{
                          borderColor: `${selectedTier.accentHex}70`,
                          backgroundColor: `${selectedTier.accentHex}1c`,
                          color: selectedTier.accentHex,
                        }}
                      >
                        {selectedTier.name}
                      </span>
                      <span className="text-xs font-extrabold text-slate-300">
                        Uncover 3 Matching Multipliers
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                      Drag across the metallic foil tiles or click any tile to scratch · Virtual GC only
                    </p>
                  </div>

                  {scratchCard && !scratchCard.settled && (
                    <button
                      type="button"
                      onClick={revealAllScratchCells}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/55 bg-amber-400/15 px-3 py-1.5 text-xs font-black text-amber-200 transition hover:bg-amber-400/25"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Reveal All</span>
                    </button>
                  )}
                </div>

                {/* Tactile 3×3 Metallic Foil Grid */}
                {scratchCard ? (
                  <div className="mx-auto max-w-lg space-y-3">
                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                      {scratchCard.cells.map((sym, idx) => (
                        <ScratchFoilTile
                          key={`${scratchCard.id}-tile-${idx}`}
                          index={idx}
                          cardId={scratchCard.id}
                          tier={SCRATCH_TIERS.find((t) => t.id === scratchCard.tierId) ?? selectedTier}
                          symbol={sym}
                          revealed={scratchCard.revealed[idx]}
                          isWinner={scratchCard.winningIndices.includes(idx)}
                          settled={scratchCard.settled}
                          registerScratchFn={registerScratchFn}
                          onReveal={revealScratchCell}
                          onPointerScratchStart={() => {
                            scratchDraggingRef.current = true
                          }}
                        />
                      ))}
                    </div>

                    {/* Settled Scratch Outcome Callout (permanently reserved slot for 0px shift) */}
                    <div
                      className={`flex min-h-[54px] flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 transition-colors ${
                        scratchCard.settled
                          ? scratchCard.payout > 0
                            ? 'border-[#00e701]/70 bg-[#072615]/92 text-[#dcfce7] shadow-[0_0_24px_rgba(0,231,1,0.25)]'
                            : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                          : 'border-white/10 bg-black/30 text-slate-300'
                      }`}
                    >
                      {scratchCard.settled ? (
                        <>
                          <div className="flex items-center gap-2">
                            <Sparkles
                              className={`h-4 w-4 ${
                                scratchCard.payout > 0 ? 'text-[#fde047]' : 'text-slate-400'
                              }`}
                            />
                            <span className="text-xs font-black uppercase tracking-wide">
                              {scratchCard.payout > 0
                                ? `3-OF-A-KIND ${scratchCard.winningMultiplier}× HIT! +${formatCredits(scratchCard.payout)}`
                                : 'No 3-of-a-kind match this card · Try another vault!'}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={balance < selectedTier.cost}
                            onClick={() => buyScratchCard(selectedTier)}
                            className="stake-cta-primary rounded-lg px-3.5 py-1.5 text-xs font-black uppercase"
                          >
                            Scratch Again ({selectedTier.cost} GC)
                          </button>
                        </>
                      ) : (
                        <>
                          <div className="flex items-center gap-2">
                            <Sparkles className="h-4 w-4 text-amber-300/75" />
                            <span className="text-xs font-bold text-slate-300">
                              Reveal 3 matching multipliers to win
                            </span>
                          </div>
                          <span className="text-[11px] font-black text-amber-300 tabular-nums">
                            {revealedCount} / 9 Revealed
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1">
                        <ShieldCheck className="h-3.5 w-3.5 text-[#00e701]" />
                        Provable Nonce #{scratchCard.receipt.nonce} · {scratchCard.receipt.serverSeedHash.slice(0, 10)}…
                      </span>
                      <span className="tabular-nums">{revealedCount} / 9 Scratched</span>
                    </div>
                  </div>
                ) : (
                  <div className="mx-auto flex max-w-lg flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-black/25 px-5 py-12 text-center">
                    <div
                      className="grid h-16 w-16 place-items-center rounded-2xl border-2 shadow-lg"
                      style={{
                        borderColor: selectedTier.accentHex,
                        background: `linear-gradient(135deg, ${selectedTier.foilStart}, ${selectedTier.foilMid})`,
                      }}
                    >
                      <Ticket className="h-8 w-8 text-[#0b0f14]" />
                    </div>
                    <h2 className="mt-3 text-lg font-black text-white">
                      {selectedTier.name} · {selectedTier.cost.toLocaleString('en-US')} GC
                    </h2>
                    <p className="mt-1 max-w-sm text-xs text-[var(--text-secondary)]">
                      Uncover 3 matching vault multipliers across the 3×3 brushed foil grid to win up to{' '}
                      <strong className="text-[#fde047]">1,000×</strong> practice credits instantly.
                    </p>
                    <button
                      type="button"
                      disabled={balance < selectedTier.cost}
                      onClick={() => buyScratchCard(selectedTier)}
                      className="stake-cta-primary mt-5 inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-black uppercase tracking-wide"
                    >
                      <Sparkles className="h-4 w-4" />
                      <span>Mint Practice Scratcher · {selectedTier.cost.toLocaleString('en-US')} GC</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Recent Scratch Vault Tape */}
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
                <div className="mb-1.5 text-xs font-black uppercase tracking-wider text-[var(--text-secondary)]">
                  Recent Scratch Vault Cards
                </div>
                <div className="no-scrollbar flex min-h-[30px] items-center gap-1.5 overflow-x-auto">
                  {scratchHistory.length === 0 ? (
                    <span className="text-xs text-[var(--text-muted)]">
                      Revealed scratcher outcomes appear here.
                    </span>
                  ) : (
                    scratchHistory.map((item) => (
                      <span
                        key={item.id}
                        className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-extrabold tabular-nums ${
                          item.payout > 0
                            ? 'border-[#00e701]/55 bg-[#00e701]/14 text-[#86efac]'
                            : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                        }`}
                      >
                        {item.tierName} · {item.payout > 0 ? `${formatMultiplier(item.multiplier)} (+${formatCredits(item.payout)})` : 'Miss'}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Sticky Mobile Thumb-First Dock (< md) */}
        <div
          data-mobile-show-dock="true"
          className="sticky bottom-0 z-30 mt-auto w-full rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.48)] backdrop-blur-md md:hidden"
        >
          {arenaMode === 'lightning' ? (
            <>
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {CHIP_VALUES.map((val) => {
                    const active = chipValue === val
                    return (
                      <button
                        key={`mob-lr-${val}`}
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setChipValue(val)
                          playSound('chip')
                          triggerHaptic('tap')
                        }}
                        className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-40 ${
                          active
                            ? 'border-amber-300 bg-amber-400/25 text-amber-200'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                        }`}
                      >
                        {val}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    disabled={isBusy || Object.keys(lastBets).length === 0}
                    onClick={repeatBets}
                    className="shrink-0 rounded-lg border border-cyan-400/45 bg-cyan-500/15 px-2 py-1 text-[10px] font-black text-cyan-200 disabled:opacity-35"
                  >
                    Rebet
                  </button>
                </div>
                <span className="shrink-0 rounded-lg border border-cyan-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-cyan-300 tabular-nums">
                  {formatCredits(totalStake)}
                </span>
              </div>

              <button
                type="button"
                disabled={isBusy}
                onClick={spinLightningWheel}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#34d399] to-[#22d3ee] px-4 py-2.5 text-sm font-black uppercase tracking-wide text-[#041812] shadow-[0_6px_24px_rgba(34,211,238,0.34)] active:scale-[0.98] disabled:opacity-45"
              >
                <Zap className="h-4 w-4 fill-current" />
                <span>
                  {spinPhase === 'striking'
                    ? '⚡ Striking...'
                    : spinPhase === 'spinning'
                      ? 'Wheel Spinning...'
                      : 'Spin Lightning'}
                </span>
              </button>
            </>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {SCRATCH_TIERS.map((tier) => {
                    const active = tier.id === selectedTierId
                    return (
                      <button
                        key={`mob-sc-${tier.id}`}
                        type="button"
                        disabled={Boolean(scratchCard && !scratchCard.settled)}
                        onClick={() => {
                          playSound('click')
                          triggerHaptic('tap')
                          setSelectedTierId(tier.id)
                        }}
                        className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-40 ${
                          active
                            ? 'border-amber-300 bg-amber-400/25 text-amber-200'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                        }`}
                      >
                        {tier.cost >= 1000 ? `${tier.cost / 1000}K` : tier.cost}
                      </button>
                    )
                  })}
                </div>
                <span className="shrink-0 rounded-lg border border-amber-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-amber-300 tabular-nums">
                  {selectedTier.cost.toLocaleString('en-US')} GC
                </span>
              </div>

              {scratchCard && !scratchCard.settled ? (
                <button
                  type="button"
                  onClick={revealAllScratchCells}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#fde047] to-[#f59e0b] px-4 py-2.5 text-sm font-black uppercase text-[#1a1002] active:scale-[0.98]"
                >
                  <Eye className="h-4 w-4" />
                  <span>Reveal All ({9 - revealedCount} Left)</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={balance < selectedTier.cost}
                  onClick={() => buyScratchCard(selectedTier)}
                  className="stake-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-black uppercase active:scale-[0.98] disabled:opacity-45"
                >
                  <Ticket className="h-4 w-4" />
                  <span>Buy Scratcher ({selectedTier.cost.toLocaleString('en-US')} GC)</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <AnimeCutInOverlay
        payload={cutIn}
        onComplete={() => setCutIn(null)}
        reducedMotion={reducedMotion}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="lightning-roulette"
        gameTitle={bigWin?.title ?? 'Lightning Roulette'}
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default LightningRouletteGame
