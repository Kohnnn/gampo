import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Dices,
  Flame,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextRoll, verifyRoll } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { ChipStack, chipDenominationForAmount } from '../../engines/table/ChipStack'

const GAME_SLUG = 'craps-live' as GameSlug
const BASE_RTP_PCT = 98.6
const POINT_NUMBERS = [4, 5, 6, 8, 9, 10] as const
type PointNumber = (typeof POINT_NUMBERS)[number]

export type CrapsBetSpotId =
  | 'pass'
  | 'dontPass'
  | 'field'
  | 'place4'
  | 'place5'
  | 'place6'
  | 'place8'
  | 'place9'
  | 'place10'
  | 'hard4'
  | 'hard6'
  | 'hard8'
  | 'hard10'
  | 'any7'
  | 'fire'

type CrapsBetMap = Record<CrapsBetSpotId, number>

const EMPTY_BETS: CrapsBetMap = {
  pass: 0,
  dontPass: 0,
  field: 0,
  place4: 0,
  place5: 0,
  place6: 0,
  place8: 0,
  place9: 0,
  place10: 0,
  hard4: 0,
  hard6: 0,
  hard8: 0,
  hard10: 0,
  any7: 0,
  fire: 0,
}

const ALL_SPOTS: readonly CrapsBetSpotId[] = [
  'pass',
  'dontPass',
  'field',
  'place4',
  'place5',
  'place6',
  'place8',
  'place9',
  'place10',
  'hard4',
  'hard6',
  'hard8',
  'hard10',
  'any7',
  'fire',
]

const PLACE_SPOTS: ReadonlyArray<{
  id: CrapsBetSpotId
  num: PointNumber
  oddsLabel: string
  totalMult: number
}> = [
  { id: 'place4', num: 4, oddsLabel: '9:5', totalMult: 14 / 5 },
  { id: 'place5', num: 5, oddsLabel: '7:5', totalMult: 12 / 5 },
  { id: 'place6', num: 6, oddsLabel: '7:6', totalMult: 13 / 6 },
  { id: 'place8', num: 8, oddsLabel: '7:6', totalMult: 13 / 6 },
  { id: 'place9', num: 9, oddsLabel: '7:5', totalMult: 12 / 5 },
  { id: 'place10', num: 10, oddsLabel: '9:5', totalMult: 14 / 5 },
]

const HARDWAY_SPOTS: ReadonlyArray<{
  id: CrapsBetSpotId
  num: number
  face: number
  label: string
  mult: number
}> = [
  { id: 'hard4', num: 4, face: 2, label: 'Hard 4', mult: 8 },
  { id: 'hard6', num: 6, face: 3, label: 'Hard 6', mult: 10 },
  { id: 'hard8', num: 8, face: 4, label: 'Hard 8', mult: 10 },
  { id: 'hard10', num: 10, face: 5, label: 'Hard 10', mult: 8 },
]

const QUICK_CHIPS = [
  { label: '1', amount: 1 },
  { label: '5', amount: 5 },
  { label: '25', amount: 25 },
  { label: '100', amount: 100 },
  { label: '1K', amount: 1_000 },
] as const

const FIRE_TIERS = [
  { pts: 4, mult: 25, label: '4 PTS · 25×' },
  { pts: 5, mult: 250, label: '5 PTS · 250×' },
  { pts: 6, mult: 1000, label: '6 PTS · 1,000×' },
] as const

interface CrapsRollHistory {
  id: string
  rollNumber: number
  d1: number
  d2: number
  total: number
  isHard: boolean
  pointBefore: PointNumber | null
  pointAfter: PointNumber | null
  callLabel: string
  net: number
  receipt: FairnessReceipt
}

function rollToDie(roll: number): number {
  const clamped = Math.min(0.999999999, Math.max(0, roll))
  return Math.floor(clamped * 6) + 1
}

export function verifyCrapsDie(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
  dieScope: 'd1' | 'd2',
): number {
  return rollToDie(verifyRoll(serverSeed, clientSeed, nonce, `craps-live:${dieScope}`))
}

function sumBets(map: CrapsBetMap): number {
  let acc = 0
  for (const key of ALL_SPOTS) acc += map[key]
  return round2(acc)
}

function isPointNumber(n: number): n is PointNumber {
  return n === 4 || n === 5 || n === 6 || n === 8 || n === 9 || n === 10
}

function fireMultiplierForPoints(count: number): number {
  if (count >= 6) return 1000
  if (count === 5) return 250
  if (count === 4) return 25
  return 0
}

const PIP_COORDS: Record<number, ReadonlyArray<readonly [number, number]>> = {
  1: [[50, 50]],
  2: [
    [27, 27],
    [73, 73],
  ],
  3: [
    [27, 27],
    [50, 50],
    [73, 73],
  ],
  4: [
    [27, 27],
    [73, 27],
    [27, 73],
    [73, 73],
  ],
  5: [
    [27, 27],
    [73, 27],
    [50, 50],
    [27, 73],
    [73, 73],
  ],
  6: [
    [27, 24],
    [73, 24],
    [27, 50],
    [73, 50],
    [27, 76],
    [73, 76],
  ],
}

interface PrecisionCrimsonDieProps {
  value: number
  rolling: boolean
  reducedMotion: boolean
  index: number
}

function PrecisionCrimsonDie({
  value,
  rolling,
  reducedMotion,
  index,
}: PrecisionCrimsonDieProps) {
  const safeVal = Math.min(6, Math.max(1, Math.round(value)))
  const pips = PIP_COORDS[safeVal] ?? PIP_COORDS[1]
  const gradId = `crimson-die-grad-${index}`

  return (
    <motion.div
      aria-label={rolling ? `Die ${index + 1} tumbling` : `Die ${index + 1}: ${safeVal}`}
      animate={
        reducedMotion
          ? { scale: 1 }
          : rolling
            ? {
                x: index === 0 ? [-18, 12, -8, 10, -4, 0] : [18, -14, 10, -8, 5, 0],
                y: index === 0 ? [-14, 10, -16, 6, -8, 0] : [-10, 14, -12, 8, -6, 0],
                rotate: index === 0 ? [-32, 48, -28, 36, -18, 0] : [36, -44, 30, -24, 14, 0],
                scale: [0.92, 1.12, 0.96, 1.08, 1],
              }
            : { x: 0, y: 0, rotate: 0, scale: [1.14, 0.96, 1] }
      }
      transition={
        rolling && !reducedMotion
          ? { duration: 0.42, repeat: Infinity, ease: 'easeInOut' }
          : { type: 'spring', stiffness: 420, damping: 22 }
      }
      className="relative h-16 w-16 drop-shadow-[0_12px_20px_rgba(0,0,0,0.72)] sm:h-[74px] sm:w-[74px]"
    >
      <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ff4d6d" stopOpacity="0.94" />
            <stop offset="48%" stopColor="#b91c1c" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#580814" stopOpacity="0.96" />
          </linearGradient>
        </defs>
        {/* Translucent ruby precision acrylic body */}
        <rect
          x="5"
          y="5"
          width="90"
          height="90"
          rx="14"
          fill={`url(#${gradId})`}
          stroke="#fda4af"
          strokeOpacity="0.62"
          strokeWidth="2.4"
        />
        {/* Internal bevel depth */}
        <rect
          x="10"
          y="10"
          width="80"
          height="80"
          rx="10"
          fill="none"
          stroke="#fecdd3"
          strokeOpacity="0.22"
          strokeWidth="1.5"
        />
        {/* Top glossy acrylic specular highlight */}
        <path
          d="M16 14 H84 Q88 14 88 22 Q54 34 12 24 Q12 14 16 14 Z"
          fill="rgba(255,255,255,0.28)"
        />
        {/* Recessed flush casino ivory pips */}
        {pips.map(([cx, cy], idx) => (
          <g key={idx}>
            <circle cx={cx} cy={cy + 1.4} r="9.5" fill="rgba(40,0,8,0.45)" />
            <circle cx={cx} cy={cy} r="8.8" fill="#fffaf5" />
            <circle cx={cx - 2.2} cy={cy - 2.2} r="2.2" fill="#ffffff" />
          </g>
        ))}
      </svg>
    </motion.div>
  )
}

export function CrapsLiveGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const [selectedChip, setSelectedChip] = useState<number>(25)
  const [stagedBets, setStagedBets] = useState<CrapsBetMap>(EMPTY_BETS)
  const [workingBets, setWorkingBets] = useState<CrapsBetMap>(EMPTY_BETS)
  const [lastStagedBets, setLastStagedBets] = useState<CrapsBetMap | null>(null)

  const [point, setPoint] = useState<PointNumber | null>(null)
  const [firePoints, setFirePoints] = useState<PointNumber[]>([])
  const [dice, setDice] = useState<readonly [number, number]>([4, 3])
  const [rolling, setRolling] = useState(false)
  const [lastWinningSpots, setLastWinningSpots] = useState<Set<CrapsBetSpotId>>(new Set())

  const [calloutBanner, setCalloutBanner] = useState<{
    headline: string
    subline: string
    tone: 'win' | 'fire' | 'point' | 'lose'
  } | null>(null)

  const [history, setHistory] = useState<CrapsRollHistory[]>([])
  const [results, setResults] = useState<BetResult[]>([])

  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(
    'Underground felt open! Place Pass, Field, Place, Hardways, or Fire Bet.',
  )
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const rollSeqRef = useRef(0)
  const rollingRef = useRef(false)
  rollingRef.current = rolling
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const combinedBets = useMemo<CrapsBetMap>(() => {
    const out = { ...EMPTY_BETS }
    for (const key of ALL_SPOTS) {
      out[key] = round2(stagedBets[key] + workingBets[key])
    }
    return out
  }, [stagedBets, workingBets])

  const stagedTotal = useMemo(() => sumBets(stagedBets), [stagedBets])
  const workingTotal = useMemo(() => sumBets(workingBets), [workingBets])
  const tableTotal = useMemo(() => round2(stagedTotal + workingTotal), [stagedTotal, workingTotal])
  const lastStagedTotal = useMemo(
    () => (lastStagedBets ? sumBets(lastStagedBets) : 0),
    [lastStagedBets],
  )

  const addChipToSpot = useCallback(
    (spot: CrapsBetSpotId) => {
      if (rollingRef.current) return
      // Fire Bet can only be staked before a point is established on the shooter's run
      if (spot === 'fire' && (point !== null || firePoints.length > 0)) {
        playSound('click')
        setHostCallout('Fire Bet locks on the Come-Out roll before the first Point!')
        return
      }
      const liveBalance = walletStore.getState().balance
      const available = round2(Math.max(0, liveBalance - sumBets(stagedBets)))
      if (available < 1) {
        playSound('lose')
        setHostCallout('Bankroll fully staged — roll the bones!')
        return
      }
      const addAmt = round2(Math.min(selectedChip, available))
      triggerHaptic('tap')
      playSound('chip')
      setStagedBets((prev) => ({ ...prev, [spot]: round2(prev[spot] + addAmt) }))
      setCalloutBanner(null)
    },
    [firePoints.length, point, selectedChip, stagedBets],
  )

  const clearSpot = useCallback((spot: CrapsBetSpotId) => {
    if (rollingRef.current) return
    playSound('click')
    setStagedBets((prev) => ({ ...prev, [spot]: 0 }))
  }, [])

  const handleClearStaged = useCallback(() => {
    if (rollingRef.current) return
    playSound('click')
    setStagedBets(EMPTY_BETS)
    setCalloutBanner(null)
  }, [])

  const handleDoubleStaged = useCallback(() => {
    if (rollingRef.current) return
    const current = sumBets(stagedBets)
    if (current < 1) return
    const liveBalance = walletStore.getState().balance
    const scale = current * 2 <= liveBalance ? 2 : liveBalance > current ? liveBalance / current : 1
    if (scale <= 1) {
      playSound('lose')
      return
    }
    playSound('chip')
    const next = { ...EMPTY_BETS }
    for (const key of ALL_SPOTS) next[key] = round2(stagedBets[key] * scale)
    setStagedBets(next)
  }, [stagedBets])

  const handleRebet = useCallback(() => {
    if (rollingRef.current || !lastStagedBets) return
    const prevTotal = sumBets(lastStagedBets)
    if (prevTotal < 1) return
    const liveBalance = walletStore.getState().balance
    if (liveBalance < 1) {
      playSound('lose')
      return
    }
    const scale = prevTotal <= liveBalance ? 1 : liveBalance / prevTotal
    const next = { ...EMPTY_BETS }
    for (const key of ALL_SPOTS) {
      if (key === 'fire' && (point !== null || firePoints.length > 0)) continue
      next[key] = round2(lastStagedBets[key] * scale)
    }
    playSound('chip')
    setStagedBets(next)
    setCalloutBanner(null)
  }, [firePoints.length, lastStagedBets, point])

  const executeRoll = useCallback(
    (incomingStaged: CrapsBetMap) => {
      if (rollingRef.current) return
      const newStake = sumBets(incomingStaged)
      const activeTotal = round2(newStake + sumBets(workingBets))
      if (activeTotal < 1) {
        playSound('click')
        setHostCallout('Tap Pass Line, Field, Place, or Hardways to stake chips!')
        return
      }

      if (newStake > 0) {
        if (!placeStake(newStake, GAME_SLUG)) {
          playSound('lose')
          setHostCallout('Insufficient GC balance for staged bet.')
          return
        }
        setLastStagedBets(incomingStaged)
      }

      const activeBets: CrapsBetMap = { ...EMPTY_BETS }
      for (const key of ALL_SPOTS) {
        activeBets[key] = round2(workingBets[key] + incomingStaged[key])
      }

      setStagedBets(EMPTY_BETS)
      setWorkingBets(activeBets)
      setRolling(true)
      setCalloutBanner(null)
      setLastWinningSpots(new Set())
      setHostMood('deal')
      setHostCallout(
        point === null
          ? 'Come-Out Roll! Dice are out!'
          : `Point is ${point}! Shooter rolling…`,
      )

      // Provably Fair 2d6 via rng.nextRoll
      const r1 = nextRoll('craps-live:d1')
      const r2 = nextRoll('craps-live:d2')
      const d1 = rollToDie(r1.roll)
      const d2 = rollToDie(r2.roll)
      const total = d1 + d2
      const isHard = d1 === d2

      playSound('diceRoll')
      triggerHaptic('spinKick')

      const fast = storeTurbo || reducedMotion
      const durationMs = fast ? 240 : 880

      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        setDice([d1, d2])
        playSound('diceLand')
        triggerHaptic('slamStop')

        const nextWorking: CrapsBetMap = { ...activeBets }
        const winningSpots = new Set<CrapsBetSpotId>()
        let totalReturn = 0
        let resolvedStake = 0
        let hitHardway = false
        let hitFireMult = 0
        let nextPoint: PointNumber | null = point
        let nextFirePoints: PointNumber[] = [...firePoints]
        let callLabel = `${total}${isHard && total >= 4 && total <= 10 ? ' HARD' : ''}`

        const boostMult = (baseMult: number) =>
          oddsMode === 'strict' ? baseMult : oddsPayoutMultiplier(baseMult, 0.986, oddsMode)

        // 1. Field Bet (One-roll: 2× on 3,4,9,10,11; 3× on 2 & 12)
        if (activeBets.field > 0) {
          resolvedStake += activeBets.field
          nextWorking.field = 0
          if (total === 2 || total === 12) {
            totalReturn = round2(totalReturn + activeBets.field * boostMult(3))
            winningSpots.add('field')
          } else if (total === 3 || total === 4 || total === 9 || total === 10 || total === 11) {
            totalReturn = round2(totalReturn + activeBets.field * boostMult(2))
            winningSpots.add('field')
          }
        }

        // 2. Any 7 (One-roll: 5× total return)
        if (activeBets.any7 > 0) {
          resolvedStake += activeBets.any7
          nextWorking.any7 = 0
          if (total === 7) {
            totalReturn = round2(totalReturn + activeBets.any7 * boostMult(5))
            winningSpots.add('any7')
          }
        }

        // 3. Hardways (Hard 4/10 -> 8×, Hard 6/8 -> 10×; lose on 7 or easy version)
        for (const hw of HARDWAY_SPOTS) {
          const amt = activeBets[hw.id]
          if (amt <= 0) continue
          if (total === hw.num && isHard) {
            resolvedStake += amt
            nextWorking[hw.id] = 0
            totalReturn = round2(totalReturn + amt * boostMult(hw.mult))
            winningSpots.add(hw.id)
            hitHardway = true
          } else if (total === 7 || (total === hw.num && !isHard)) {
            resolvedStake += amt
            nextWorking[hw.id] = 0
          }
        }

        // 4. Place Bets (Working when Point is ON; OFF/protected on Come-Out 7)
        for (const pl of PLACE_SPOTS) {
          const amt = activeBets[pl.id]
          if (amt <= 0) continue
          if (total === pl.num) {
            resolvedStake += amt
            nextWorking[pl.id] = 0
            totalReturn = round2(totalReturn + amt * boostMult(pl.totalMult))
            winningSpots.add(pl.id)
          } else if (total === 7 && point !== null) {
            resolvedStake += amt
            nextWorking[pl.id] = 0
          }
        }

        // 5. Pass Line, Don't Pass, Point Puck & Fire Bet Progression
        if (point === null) {
          // COME-OUT ROLL
          if (total === 7 || total === 11) {
            callLabel = total === 7 ? 'NATURAL 7!' : 'YO-LEVEN 11!'
            if (activeBets.pass > 0) {
              resolvedStake += activeBets.pass
              nextWorking.pass = 0
              totalReturn = round2(totalReturn + activeBets.pass * boostMult(2))
              winningSpots.add('pass')
            }
            if (activeBets.dontPass > 0) {
              resolvedStake += activeBets.dontPass
              nextWorking.dontPass = 0
            }
          } else if (total === 2 || total === 3 || total === 12) {
            callLabel = total === 2 ? 'SNAKE EYES 2' : total === 12 ? 'BOXCARS 12' : 'CRAPS 3'
            if (activeBets.pass > 0) {
              resolvedStake += activeBets.pass
              nextWorking.pass = 0
            }
            if (activeBets.dontPass > 0) {
              resolvedStake += activeBets.dontPass
              nextWorking.dontPass = 0
              if (total === 12) {
                // Bar 12 Push
                totalReturn = round2(totalReturn + activeBets.dontPass)
              } else {
                totalReturn = round2(totalReturn + activeBets.dontPass * boostMult(2))
                winningSpots.add('dontPass')
              }
            }
          } else if (isPointNumber(total)) {
            nextPoint = total
            callLabel = `POINT IS ${total}`
          }
        } else {
          // POINT IS ON
          if (total === point) {
            callLabel = `POINT ${point} MADE!`
            nextPoint = null
            if (activeBets.pass > 0) {
              resolvedStake += activeBets.pass
              nextWorking.pass = 0
              totalReturn = round2(totalReturn + activeBets.pass * boostMult(2))
              winningSpots.add('pass')
            }
            if (activeBets.dontPass > 0) {
              resolvedStake += activeBets.dontPass
              nextWorking.dontPass = 0
            }
            // Record unique Fire Bet point
            if (!nextFirePoints.includes(point)) {
              nextFirePoints = [...nextFirePoints, point]
            }
            // Instant 1,000x Fire Bet sweep if all 6 unique points made!
            if (nextFirePoints.length >= 6 && activeBets.fire > 0) {
              const fMult = boostMult(1000)
              hitFireMult = 1000
              resolvedStake += activeBets.fire
              nextWorking.fire = 0
              totalReturn = round2(totalReturn + activeBets.fire * fMult)
              winningSpots.add('fire')
              nextFirePoints = []
            }
          } else if (total === 7) {
            callLabel = 'SEVEN OUT!'
            nextPoint = null
            if (activeBets.pass > 0) {
              resolvedStake += activeBets.pass
              nextWorking.pass = 0
            }
            if (activeBets.dontPass > 0) {
              resolvedStake += activeBets.dontPass
              nextWorking.dontPass = 0
              totalReturn = round2(totalReturn + activeBets.dontPass * boostMult(2))
              winningSpots.add('dontPass')
            }
            // Settle Fire Bet on Seven-Out
            if (activeBets.fire > 0) {
              resolvedStake += activeBets.fire
              nextWorking.fire = 0
              const fBase = fireMultiplierForPoints(nextFirePoints.length)
              if (fBase > 0) {
                hitFireMult = fBase
                totalReturn = round2(totalReturn + activeBets.fire * boostMult(fBase))
                winningSpots.add('fire')
              }
            }
            nextFirePoints = []
          }
        }

        const stakeBasis = resolvedStake > 0 ? resolvedStake : newStake > 0 ? newStake : activeTotal
        const effectiveMult = stakeBasis > 0 ? round2(totalReturn / stakeBasis) : 0
        const net = round2(totalReturn - resolvedStake)

        if (totalReturn > 0) {
          creditReturn(totalReturn, GAME_SLUG, {
            d1,
            d2,
            total,
            isHard,
            multiplier: effectiveMult,
            callLabel,
          })
        }

        rollSeqRef.current += 1
        const rNum = rollSeqRef.current

        setPoint(nextPoint)
        setFirePoints(nextFirePoints)
        setWorkingBets(nextWorking)
        setLastWinningSpots(winningSpots)
        setRolling(false)

        const entry: CrapsRollHistory = {
          id: `craps-${rNum}-${r2.nonce}`,
          rollNumber: rNum,
          d1,
          d2,
          total,
          isHard,
          pointBefore: point,
          pointAfter: nextPoint,
          callLabel,
          net,
          receipt: r2,
        }
        setHistory((prev) => [entry, ...prev].slice(0, 48))
        setResults((prev) =>
          [
            {
              id: entry.id,
              game: GAME_SLUG,
              stake: round2(stakeBasis),
              payout: totalReturn,
              net,
              multiplier: effectiveMult,
              won: totalReturn > 0 && totalReturn >= resolvedStake,
              nonce: r2.nonce,
              roll: r2.roll,
              fairness: r2,
              createdAt: Date.now(),
              meta: { d1, d2, total, isHard, callLabel, firePoints: nextFirePoints.length },
            },
            ...prev,
          ].slice(0, 40),
        )

        const triggerBigShowcase =
          hitFireMult > 0 || hitHardway || effectiveMult >= getBigWinThreshold(GAME_SLUG)

        if (hitFireMult > 0) {
          playSound('slotJackpot')
          playSound('bigwin')
          triggerHaptic('bigWin')
          setHostMood('bigwin')
          setHostCallout(`FIRE BET ${hitFireMult}× ERUPTION! +${formatCompactGc(totalReturn)}!`)
          setCalloutBanner({
            headline: `FIRE BET ${hitFireMult}× HIT!`,
            subline: `+${formatCredits(totalReturn)} credited`,
            tone: 'fire',
          })
          setCutIn({
            id: `craps-fire-${rNum}`,
            title: `${hitFireMult}× FIRE BET!`,
            subtitle: `UNDERGROUND LEGEND · +${formatCompactGc(totalReturn)}`,
            badge: 'FIRE STREAK JACKPOT',
            mascotSrc: '/assets/games/hosts/host-roulette-win.webp?v=2120',
            accentHex: '#fb923c',
            secondaryHex: '#7c2d12',
            durationMs: 960,
          })
          setBigWin({
            amount: totalReturn,
            multiplier: Math.max(hitFireMult, effectiveMult),
            hitContext: `${hitFireMult}× FIRE BET STREAK`,
            hitSubdetail: `Dice [${d1} + ${d2} = ${total}]`,
          })
        } else if (triggerBigShowcase && totalReturn > 0) {
          playSound('bigwin')
          triggerHaptic('bigWin')
          setHostMood('bigwin')
          setHostCallout(
            hitHardway
              ? `HARD ${total} SMASH! ${d1}-${d2} PAYS BIG!`
              : `${callLabel} · ${effectiveMult.toFixed(1)}× HIT!`,
          )
          setCalloutBanner({
            headline: hitHardway ? `HARD ${total} HIT!` : `${callLabel} · ${effectiveMult.toFixed(1)}×`,
            subline: `+${formatCredits(totalReturn)} returned`,
            tone: 'win',
          })
          setCutIn({
            id: `craps-cutin-${rNum}`,
            title: hitHardway ? `HARD ${total}!` : `${effectiveMult.toFixed(1)}× CRAPS HIT!`,
            subtitle: `[${d1} + ${d2}] · +${formatCompactGc(totalReturn)}`,
            badge: hitHardway ? 'HARDWAY PRECISION' : 'UNDERGROUND HOT SHOOTER',
            mascotSrc: '/assets/games/hosts/host-roulette-win.webp?v=2120',
            accentHex: '#fb7185',
            secondaryHex: '#064e3b',
            durationMs: 880,
          })
          setBigWin({
            amount: totalReturn,
            multiplier: Math.max(hitHardway ? (total === 6 || total === 8 ? 10 : 8) : effectiveMult, effectiveMult),
            hitContext: hitHardway ? `HARD ${total} (${d1}-${d2})` : callLabel,
            hitSubdetail: `Total return ${formatCredits(totalReturn)}`,
          })
        } else if (totalReturn > 0) {
          playSound('win')
          triggerHaptic('win')
          setHostMood('win')
          setHostCallout(`${callLabel} — +${formatCompactGc(totalReturn)} paid on felt!`)
          setCalloutBanner({
            headline: callLabel,
            subline: `+${formatCredits(totalReturn)} returned`,
            tone: 'win',
          })
        } else if (point === null && nextPoint !== null) {
          playSound('chip')
          triggerHaptic('reelStop')
          setHostMood('tension')
          setHostCallout(`Point is ON ${nextPoint}! Roll ${nextPoint} before 7!`)
          setCalloutBanner({
            headline: `POINT SET: ${nextPoint}`,
            subline: `Roll ${nextPoint} to win Pass · Avoid 7`,
            tone: 'point',
          })
        } else if (total === 7 && point !== null) {
          playSound('lose')
          setHostMood('bust')
          setHostCallout('Seven Out! Puck is OFF — fresh shooter come-out!')
          setCalloutBanner({
            headline: 'SEVEN OUT · PUCK OFF',
            subline: 'New Come-Out roll ready',
            tone: 'lose',
          })
        } else if (resolvedStake === 0) {
          playSound('click')
          setHostMood('idle')
          setHostCallout(`Rolled ${total} (${d1}+${d2}). Point ${nextPoint} stays ON!`)
          setCalloutBanner({
            headline: `ROLLED ${total} (${d1}+${d2})`,
            subline: `Point ${nextPoint} working — shoot again`,
            tone: 'point',
          })
        } else {
          playSound('lose')
          setHostMood('bust')
          setHostCallout(`${callLabel} — tap felt spots to shoot again!`)
          setCalloutBanner({
            headline: callLabel,
            subline: 'Place chips or Rebet to shoot',
            tone: 'lose',
          })
        }
      }, durationMs)
    },
    [creditReturn, firePoints, oddsMode, placeStake, point, reducedMotion, storeTurbo, workingBets],
  )

  const handleShootAction = useCallback(() => {
    if (rollingRef.current) return
    if (stagedTotal >= 1 || workingTotal >= 1) {
      executeRoll(stagedBets)
      return
    }
    if (lastStagedBets && lastStagedTotal >= 1) {
      const liveBalance = walletStore.getState().balance
      if (liveBalance < 1) {
        playSound('lose')
        return
      }
      const scale = lastStagedTotal <= liveBalance ? 1 : liveBalance / lastStagedTotal
      const next = { ...EMPTY_BETS }
      for (const key of ALL_SPOTS) {
        if (key === 'fire' && (point !== null || firePoints.length > 0)) continue
        next[key] = round2(lastStagedBets[key] * scale)
      }
      if (sumBets(next) >= 1) {
        executeRoll(next)
        return
      }
    }
    // Quick 1-tap default: stake selectedChip on Pass Line if balance allows
    const liveBalance = walletStore.getState().balance
    if (liveBalance >= 1) {
      const stake = round2(Math.min(selectedChip, liveBalance))
      executeRoll({ ...EMPTY_BETS, pass: stake })
    }
  }, [
    executeRoll,
    firePoints.length,
    lastStagedBets,
    lastStagedTotal,
    point,
    selectedChip,
    stagedBets,
    stagedTotal,
    workingTotal,
  ])

  useGameSpacebar(handleShootAction, !rolling)

  const renderChipBadge = (amount: number, workingAmt: number) => {
    if (amount <= 0) return null
    return (
      <div className="pointer-events-none flex items-center gap-1">
        <ChipStack
          value={chipDenominationForAmount(amount)}
          count={Math.min(3, Math.max(1, Math.ceil(amount / chipDenominationForAmount(amount))))}
          size="sm"
          label={formatCompactGc(amount, false)}
        />
        {workingAmt > 0 && (
          <span className="rounded bg-emerald-400/20 px-1 py-0.5 text-[8px] font-black uppercase text-emerald-200 ring-1 ring-emerald-400/45">
            LIVE
          </span>
        )}
      </div>
    )
  }

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock activeRound={rolling || workingTotal > 0} results={results}>
      {/* Dark Brick-Vault & Emerald Velvet Felt Arena */}
      <div
        className="relative mx-auto w-full max-w-[1180px] overflow-x-clip rounded-2xl border border-[#e5c158]/35 p-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.78)] sm:p-4"
        style={{
          backgroundImage: `
            radial-gradient(ellipse at 50% 0%, rgba(16, 185, 129, 0.20), transparent 52%),
            radial-gradient(ellipse at 85% 95%, rgba(220, 38, 38, 0.16), transparent 52%),
            repeating-linear-gradient(0deg, rgba(255,255,255,0.025) 0px, rgba(255,255,255,0.025) 1px, transparent 1px, transparent 22px),
            repeating-linear-gradient(90deg, rgba(255,255,255,0.02) 0px, rgba(255,255,255,0.02) 1px, transparent 1px, transparent 44px),
            linear-gradient(180deg, #131012 0%, #091813 48%, #06100c 100%)
          `,
        }}
      >
        {/* Top Vault Telemetry Header */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e5c158]/25 bg-black/55 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-400/45 bg-rose-500/15 text-rose-300">
              <Dices className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="text-xs font-black uppercase tracking-[0.16em] text-[#fde68a] sm:text-sm">
                  Craps Live Underground
                </h2>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-emerald-300 ring-1 ring-emerald-400/35">
                  Vault Felt
                </span>
              </div>
              <p className="text-[10px] font-semibold text-slate-400">
                True Place Odds (9:5 · 7:5 · 7:6) · Hardways · Fire Bet up to 1,000×
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums">
            <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-slate-200">
              Balance:{' '}
              <strong className="text-[#fde68a]">{formatCompactGc(balance)}</strong>
            </span>
            <span
              className="hidden items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black sm:inline-flex"
              style={{
                borderColor: `${oddsCfg.accentHex}45`,
                backgroundColor: `${oddsCfg.accentHex}15`,
                color: oddsCfg.accentHex,
              }}
            >
              <ShieldCheck className="h-3 w-3" />
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>

        {/* Top Host Bar: Sienna (roulette hostId) */}
        <div className="mb-3">
          <Live2DTableHost
            hostId="roulette"
            mood={hostMood}
            callout={hostCallout}
            compact
          />
        </div>

        {/* DICE PIT + LIVE POINT PUCK + FIRE BET STREAK METER */}
        <div className="relative mb-3 grid grid-cols-1 gap-3 rounded-2xl border-2 border-[#e5c158]/30 bg-[radial-gradient(ellipse_at_50%_35%,rgba(16,120,76,0.45),rgba(5,32,22,0.92)_68%,rgba(3,18,12,0.98)_100%)] p-3 shadow-[inset_0_12px_36px_rgba(0,0,0,0.65)] md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center sm:p-4">
          {/* Out-of-flow floating settlement banner (ZERO layout shift) */}
          <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-3">
            <AnimatePresence>
              {calloutBanner && !rolling && (
                <motion.div
                  key={calloutBanner.headline}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -10, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className={`inline-flex flex-col items-center rounded-xl border px-3.5 py-1.5 text-center shadow-2xl backdrop-blur-md ${
                    calloutBanner.tone === 'fire'
                      ? 'border-orange-300 bg-orange-950/92 text-amber-100 shadow-[0_0_26px_rgba(251,146,60,0.55)]'
                      : calloutBanner.tone === 'win'
                        ? 'border-emerald-300/80 bg-emerald-950/92 text-emerald-100 shadow-[0_0_22px_rgba(16,185,129,0.45)]'
                        : calloutBanner.tone === 'point'
                          ? 'border-amber-300/75 bg-slate-950/90 text-amber-100'
                          : 'border-rose-400/55 bg-rose-950/90 text-rose-100'
                  }`}
                >
                  <span className="text-xs font-black uppercase tracking-wider">
                    {calloutBanner.headline}
                  </span>
                  <span className="text-[10px] font-bold opacity-90 tabular-nums">
                    {calloutBanner.subline}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Left: Live Point Puck */}
          <div className="flex items-center justify-center gap-3 md:flex-col">
            <div
              data-testid="craps-point-puck"
              className={`relative flex h-16 w-16 flex-col items-center justify-center rounded-full border-4 font-black shadow-[0_8px_22px_rgba(0,0,0,0.65)] transition-all duration-300 sm:h-[74px] sm:w-[74px] ${
                point !== null
                  ? 'border-[#fde047] bg-gradient-to-b from-white via-slate-100 to-slate-300 text-slate-950 shadow-[0_0_26px_rgba(253,224,71,0.55)]'
                  : 'border-slate-500 bg-gradient-to-b from-slate-800 via-slate-900 to-black text-slate-200'
              }`}
            >
              <span className="text-[9px] font-black uppercase tracking-[0.2em]">
                {point !== null ? 'ON' : 'OFF'}
              </span>
              <span className="text-lg font-black leading-none tabular-nums">
                {point !== null ? point : '—'}
              </span>
            </div>
            <span className="text-[10px] font-black uppercase tracking-[0.16em] text-[#fde68a]">
              {point !== null ? `Point ${point}` : 'Come-Out'}
            </span>
          </div>

          {/* Center: Dual Translucent Crimson Precision Dice Tumble Arena */}
          <div className="flex flex-col items-center justify-center gap-2 py-2">
            <div className="flex items-center justify-center gap-4 rounded-2xl border border-[#e5c158]/25 bg-black/35 px-6 py-4 shadow-[inset_0_8px_24px_rgba(0,0,0,0.7)] sm:gap-6 sm:px-9">
              <PrecisionCrimsonDie value={dice[0]} rolling={rolling} reducedMotion={reducedMotion} index={0} />
              <div className="flex flex-col items-center">
                <span className="text-[9px] font-black uppercase tracking-[0.2em] text-emerald-300/80">
                  Total
                </span>
                <span className="font-mono text-3xl font-black text-white tabular-nums drop-shadow-[0_2px_10px_rgba(0,0,0,0.8)]">
                  {rolling ? '…' : dice[0] + dice[1]}
                </span>
                <span className="text-[9px] font-extrabold text-amber-300/90">
                  {!rolling && dice[0] === dice[1] ? 'HARD PAIR' : `${dice[0]} + ${dice[1]}`}
                </span>
              </div>
              <PrecisionCrimsonDie value={dice[1]} rolling={rolling} reducedMotion={reducedMotion} index={1} />
            </div>
          </div>

          {/* Right: Fire Bet Streak Meter (4/5/6 unique points -> 25x / 250x / 1,000x) */}
          <div className="flex flex-col items-center rounded-xl border border-orange-400/35 bg-gradient-to-b from-orange-950/60 to-black/70 px-3 py-2.5 shadow-inner">
            <div className="mb-1.5 flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5 text-orange-400" />
              <span className="text-[10px] font-black uppercase tracking-[0.16em] text-orange-200">
                Fire Bet Meter ({firePoints.length}/6)
              </span>
            </div>
            <div className="grid grid-cols-6 gap-1">
              {POINT_NUMBERS.map((num) => {
                const lit = firePoints.includes(num)
                return (
                  <span
                    key={`fire-pt-${num}`}
                    className={`grid h-7 w-7 place-items-center rounded-lg border text-xs font-black tabular-nums transition ${
                      lit
                        ? 'border-amber-200 bg-gradient-to-b from-amber-300 via-orange-500 to-red-600 text-slate-950 shadow-[0_0_12px_rgba(251,146,60,0.8)]'
                        : point === num
                          ? 'border-amber-300/70 bg-amber-500/15 text-amber-200'
                          : 'border-white/12 bg-black/50 text-slate-400'
                    }`}
                  >
                    {num}
                  </span>
                )
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-1 text-[9px] font-black tabular-nums">
              {FIRE_TIERS.map((tier) => {
                const reached = firePoints.length >= tier.pts
                return (
                  <span
                    key={tier.pts}
                    className={`rounded px-1.5 py-0.5 ${
                      reached
                        ? 'bg-orange-400 text-slate-950'
                        : 'bg-white/[0.06] text-orange-200/80'
                    }`}
                  >
                    {tier.label}
                  </span>
                )
              })}
            </div>
          </div>
        </div>

        {/* FULL INTERACTIVE CRAPS VELVET BETTING FELT */}
        <div className="mb-3 space-y-2.5 rounded-2xl border-2 border-[#e5c158]/30 bg-[radial-gradient(ellipse_at_50%_20%,rgba(11,83,54,0.65),rgba(4,28,19,0.95)_75%)] p-2.5 shadow-[inset_0_4px_24px_rgba(0,0,0,0.6)] sm:p-4">
          {/* Row 1: PLACE NUMBERS 4 / 5 / 6 / 8 / 9 / 10 (True Casino Payouts) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between px-0.5">
              <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#fde68a]">
                Place Numbers · True Casino Odds
              </span>
              <span className="text-[9.5px] font-semibold text-emerald-200/75">
                Working on Point · Protected on Come-Out 7
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6 sm:gap-2">
              {PLACE_SPOTS.map((pl) => {
                const amt = combinedBets[pl.id]
                const isPoint = point === pl.num
                const isWin = lastWinningSpots.has(pl.id)
                return (
                  <button
                    key={pl.id}
                    type="button"
                    disabled={rolling}
                    onClick={() => addChipToSpot(pl.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      clearSpot(pl.id)
                    }}
                    className={`relative flex min-h-[78px] flex-col items-center justify-between rounded-xl border-2 px-2 py-2 text-center transition active:scale-[0.97] disabled:cursor-not-allowed ${
                      isWin
                        ? 'border-emerald-300 bg-emerald-500/30 shadow-[0_0_22px_rgba(16,185,129,0.5)]'
                        : isPoint
                          ? 'border-[#fde047] bg-[#164a35]/90 shadow-[0_0_18px_rgba(253,224,71,0.3)]'
                          : amt > 0
                            ? 'border-amber-300/80 bg-[#0f3e2c]/95'
                            : 'border-[#e5c158]/35 bg-[#07261b]/90 hover:border-[#fde68a]/80'
                    }`}
                  >
                    {isPoint && (
                      <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 rounded-full border border-amber-300 bg-white px-1.5 py-0.5 text-[8px] font-black uppercase text-slate-950 shadow">
                        ON
                      </span>
                    )}
                    <span className="text-lg font-black leading-none text-white tabular-nums">
                      {pl.num}
                    </span>
                    <div className="my-0.5 flex min-h-[28px] items-center justify-center">
                      {amt > 0 ? (
                        renderChipBadge(amt, workingBets[pl.id])
                      ) : (
                        <span className="text-[10px] font-black text-[#fde68a] tabular-nums">
                          Pays {pl.oddsLabel}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Row 2: PASS LINE (2×) | DON'T PASS (2×) | FIELD (2× / 3× on 2 & 12) */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {/* Pass Line */}
            <button
              type="button"
              disabled={rolling}
              onClick={() => addChipToSpot('pass')}
              onContextMenu={(e) => {
                e.preventDefault()
                clearSpot('pass')
              }}
              className={`flex min-h-[82px] flex-col items-center justify-between rounded-xl border-2 px-3 py-2.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                lastWinningSpots.has('pass')
                  ? 'border-emerald-300 bg-emerald-500/30 shadow-[0_0_24px_rgba(16,185,129,0.5)]'
                  : combinedBets.pass > 0
                    ? 'border-[#fde047] bg-[#0e442f]/95'
                    : 'border-emerald-400/45 bg-[#082d20]/90 hover:border-emerald-300'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-wider">
                <span className="text-emerald-200">Pass Line</span>
                <span className="rounded bg-black/45 px-1.5 py-0.5 text-[#fde68a]">2×</span>
              </div>
              <div className="my-1 flex min-h-[30px] items-center justify-center">
                {combinedBets.pass > 0 ? (
                  renderChipBadge(combinedBets.pass, workingBets.pass)
                ) : (
                  <span className="text-[11px] font-bold text-emerald-100/80">
                    Win 7/11 or Point
                  </span>
                )}
              </div>
            </button>

            {/* Don't Pass */}
            <button
              type="button"
              disabled={rolling}
              onClick={() => addChipToSpot('dontPass')}
              onContextMenu={(e) => {
                e.preventDefault()
                clearSpot('dontPass')
              }}
              className={`flex min-h-[82px] flex-col items-center justify-between rounded-xl border-2 px-3 py-2.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                lastWinningSpots.has('dontPass')
                  ? 'border-emerald-300 bg-emerald-500/30 shadow-[0_0_24px_rgba(16,185,129,0.5)]'
                  : combinedBets.dontPass > 0
                    ? 'border-rose-300 bg-[#3a1220]/95'
                    : 'border-rose-400/40 bg-[#230b14]/85 hover:border-rose-300'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-wider">
                <span className="text-rose-200">Don&apos;t Pass</span>
                <span className="rounded bg-black/45 px-1.5 py-0.5 text-[#fde68a]">2× · Bar 12</span>
              </div>
              <div className="my-1 flex min-h-[30px] items-center justify-center">
                {combinedBets.dontPass > 0 ? (
                  renderChipBadge(combinedBets.dontPass, workingBets.dontPass)
                ) : (
                  <span className="text-[11px] font-bold text-rose-100/80">
                    Win 2/3 or 7-Out
                  </span>
                )}
              </div>
            </button>

            {/* Field */}
            <button
              type="button"
              disabled={rolling}
              onClick={() => addChipToSpot('field')}
              onContextMenu={(e) => {
                e.preventDefault()
                clearSpot('field')
              }}
              className={`flex min-h-[82px] flex-col items-center justify-between rounded-xl border-2 px-3 py-2.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                lastWinningSpots.has('field')
                  ? 'border-amber-300 bg-amber-500/30 shadow-[0_0_24px_rgba(245,196,81,0.5)]'
                  : combinedBets.field > 0
                    ? 'border-amber-300 bg-[#3c2d0b]/95'
                    : 'border-[#e5c158]/45 bg-[#1e1808]/85 hover:border-amber-300'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-wider">
                <span className="text-amber-200">Field (One Roll)</span>
                <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-amber-200">
                  2× · 3× on 2/12
                </span>
              </div>
              <div className="my-1 flex min-h-[30px] items-center justify-center">
                {combinedBets.field > 0 ? (
                  renderChipBadge(combinedBets.field, workingBets.field)
                ) : (
                  <span className="font-mono text-[11px] font-black tracking-wider text-amber-100/85">
                    ② 3 · 4 · 9 · 10 · 11 ⑫
                  </span>
                )}
              </div>
            </button>
          </div>

          {/* Row 3: HARDWAYS (Hard 4/10 8×, Hard 6/8 10×) + ANY 7 (5×) + FIRE BET (up to 1,000×) */}
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6 sm:gap-2">
            {HARDWAY_SPOTS.map((hw) => {
              const amt = combinedBets[hw.id]
              const isWin = lastWinningSpots.has(hw.id)
              return (
                <button
                  key={hw.id}
                  type="button"
                  disabled={rolling}
                  onClick={() => addChipToSpot(hw.id)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    clearSpot(hw.id)
                  }}
                  className={`flex min-h-[76px] flex-col items-center justify-between rounded-xl border-2 px-2 py-2 text-center transition active:scale-[0.97] disabled:cursor-not-allowed ${
                    isWin
                      ? 'border-rose-300 bg-rose-500/35 shadow-[0_0_22px_rgba(244,63,94,0.5)]'
                      : amt > 0
                        ? 'border-rose-300/85 bg-[#36111c]/95'
                        : 'border-white/15 bg-black/40 hover:border-rose-300/70'
                  }`}
                >
                  <div className="flex w-full items-center justify-between text-[9.5px] font-black uppercase">
                    <span className="text-rose-200">{hw.label}</span>
                    <span className="text-[#fde68a] tabular-nums">{hw.mult}×</span>
                  </div>
                  <div className="my-0.5 flex min-h-[26px] items-center justify-center">
                    {amt > 0 ? (
                      renderChipBadge(amt, workingBets[hw.id])
                    ) : (
                      <span className="font-mono text-xs font-black text-slate-200">
                        [{hw.face}]+[{hw.face}]
                      </span>
                    )}
                  </div>
                </button>
              )
            })}

            {/* Any 7 (5×) */}
            <button
              type="button"
              disabled={rolling}
              onClick={() => addChipToSpot('any7')}
              onContextMenu={(e) => {
                e.preventDefault()
                clearSpot('any7')
              }}
              className={`flex min-h-[76px] flex-col items-center justify-between rounded-xl border-2 px-2 py-2 text-center transition active:scale-[0.97] disabled:cursor-not-allowed ${
                lastWinningSpots.has('any7')
                  ? 'border-rose-300 bg-rose-500/35 shadow-[0_0_22px_rgba(244,63,94,0.5)]'
                  : combinedBets.any7 > 0
                    ? 'border-rose-400 bg-[#3a121a]/95'
                    : 'border-rose-500/35 bg-rose-950/35 hover:border-rose-400'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[9.5px] font-black uppercase">
                <span className="text-rose-200">Any 7</span>
                <span className="text-[#fde68a]">5×</span>
              </div>
              <div className="my-0.5 flex min-h-[26px] items-center justify-center">
                {combinedBets.any7 > 0 ? (
                  renderChipBadge(combinedBets.any7, workingBets.any7)
                ) : (
                  <span className="text-[10px] font-bold text-rose-200/80">One Roll</span>
                )}
              </div>
            </button>

            {/* Fire Bet (up to 1,000×) */}
            <button
              type="button"
              disabled={rolling || (point !== null && workingBets.fire === 0)}
              onClick={() => addChipToSpot('fire')}
              onContextMenu={(e) => {
                e.preventDefault()
                clearSpot('fire')
              }}
              className={`flex min-h-[76px] flex-col items-center justify-between rounded-xl border-2 px-2 py-2 text-center transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-55 ${
                lastWinningSpots.has('fire')
                  ? 'border-orange-200 bg-orange-500/40 shadow-[0_0_24px_rgba(251,146,60,0.6)]'
                  : combinedBets.fire > 0
                    ? 'border-orange-300 bg-gradient-to-b from-orange-900/85 to-red-950/90'
                    : 'border-orange-400/50 bg-gradient-to-b from-orange-950/75 to-black/70 hover:border-orange-300'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[9.5px] font-black uppercase">
                <span className="inline-flex items-center gap-0.5 text-orange-200">
                  <Flame className="h-3 w-3 text-orange-400" />
                  Fire Bet
                </span>
                <span className="text-amber-300">1,000×</span>
              </div>
              <div className="my-0.5 flex min-h-[26px] items-center justify-center">
                {combinedBets.fire > 0 ? (
                  renderChipBadge(combinedBets.fire, workingBets.fire)
                ) : (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-orange-200/85">
                    <Sparkles className="h-3 w-3" />
                    4–6 Pts
                  </span>
                )}
              </div>
            </button>
          </div>

          {/* Desktop Chip Rack & Shoot CTA (hidden on < md) */}
          <div className="hidden flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 md:flex">
            <div className="flex items-center gap-1.5" role="group" aria-label="Select chip value">
              <span className="mr-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
                Chip
              </span>
              {QUICK_CHIPS.map((chip) => {
                const active = selectedChip === chip.amount
                return (
                  <button
                    key={chip.label}
                    type="button"
                    disabled={rolling}
                    onClick={() => {
                      triggerHaptic('tap')
                      playSound('chip')
                      setSelectedChip(chip.amount)
                    }}
                    className={`h-9 min-w-[44px] rounded-xl border px-2.5 text-xs font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
                      active
                        ? 'border-[#fde047] bg-[#fde047]/20 text-[#fde68a] shadow-[0_0_14px_rgba(253,224,71,0.3)]'
                        : 'border-white/12 bg-black/45 text-slate-200 hover:border-white/30 hover:text-white'
                    }`}
                  >
                    {chip.label}
                  </button>
                )
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={rolling || stagedTotal < 1}
                onClick={handleClearStaged}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
              <button
                type="button"
                disabled={rolling || !lastStagedBets || lastStagedTotal < 1}
                onClick={handleRebet}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Rebet
              </button>
              <button
                type="button"
                disabled={rolling || stagedTotal < 1}
                onClick={handleDoubleStaged}
                className="inline-flex h-10 items-center rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-black text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                2×
              </button>
              <button
                type="button"
                data-testid="craps-shoot-btn"
                disabled={rolling}
                onClick={handleShootAction}
                className="gampo-cta-primary inline-flex h-11 min-w-[192px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
              >
                <Dices className="h-4 w-4" />
                <span>
                  {rolling
                    ? 'Rolling…'
                    : tableTotal >= 1
                      ? `SHOOT DICE · ${formatCompactGc(tableTotal)}`
                      : `SHOOT DICE (+${selectedChip} Pass)`}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* ROLL HISTORY TAPE */}
        <div className="rounded-xl border border-[#e5c158]/20 bg-black/50 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#fde68a]">
              Underground Roll Feed ({history.length})
            </span>
            <span className="text-[10px] font-semibold text-slate-400">
              Right-click any spot to remove staged chips
            </span>
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {history.length === 0 ? (
              <span className="text-[11px] font-medium text-slate-400">
                Shoot the crimson dice to populate the Underground roll feed.
              </span>
            ) : (
              history.slice(0, 30).map((item, idx) => (
                <span
                  key={item.id}
                  title={`#${item.rollNumber}: [${item.d1}+${item.d2}=${item.total}] · ${item.callLabel}`}
                  className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 font-mono text-[11px] font-black tabular-nums ${
                    item.total === 7
                      ? 'border-rose-400/70 bg-rose-600/25 text-rose-200'
                      : item.isHard && item.total >= 4 && item.total <= 10
                        ? 'border-amber-300 bg-amber-400/20 text-amber-200'
                        : 'border-emerald-400/40 bg-emerald-950/70 text-emerald-100'
                  } ${idx === 0 ? 'ring-2 ring-white/75' : ''}`}
                >
                  <span>{item.total}</span>
                  <span className="text-[9px] opacity-75">
                    ({item.d1}-{item.d2})
                  </span>
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      {/* STICKY < md MOBILE THUMB BAR */}
      <div
        data-mobile-show-dock="true"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        {/* Row 1: Chip Pills (1 | 5 | 25 | 100 | 1K) */}
        <div className="grid grid-cols-5 gap-1" role="group" aria-label="Quick chip pills">
          {QUICK_CHIPS.map((chip) => {
            const active = selectedChip === chip.amount
            return (
              <button
                key={`m-chip-${chip.label}`}
                type="button"
                disabled={rolling}
                onClick={() => {
                  triggerHaptic('tap')
                  playSound('chip')
                  setSelectedChip(chip.amount)
                }}
                className={`h-7 rounded-lg border text-[10px] font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
                  active
                    ? 'border-[#fde047] bg-[#fde047]/20 text-[#fde68a]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                }`}
              >
                {chip.label}
              </button>
            )
          })}
        </div>

        {/* Row 2: 1-tap Pass | Field | Clear */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={rolling}
            onClick={() => addChipToSpot('pass')}
            className={`flex min-h-[38px] flex-col items-center justify-center rounded-xl border px-2 py-1 text-center active:scale-[0.97] disabled:opacity-45 ${
              combinedBets.pass > 0
                ? 'border-[#fde047] bg-emerald-900/90 text-emerald-100'
                : 'border-emerald-400/50 bg-emerald-950/80 text-emerald-200'
            }`}
          >
            <span className="text-[11px] font-black leading-tight">Pass 2×</span>
            <span className="text-[9px] font-bold text-[#fde68a] tabular-nums">
              {combinedBets.pass > 0 ? formatCompactGc(combinedBets.pass) : `+${selectedChip}`}
            </span>
          </button>

          <button
            type="button"
            disabled={rolling}
            onClick={() => addChipToSpot('field')}
            className={`flex min-h-[38px] flex-col items-center justify-center rounded-xl border px-2 py-1 text-center active:scale-[0.97] disabled:opacity-45 ${
              combinedBets.field > 0
                ? 'border-amber-300 bg-amber-900/85 text-amber-100'
                : 'border-amber-400/45 bg-amber-950/75 text-amber-200'
            }`}
          >
            <span className="text-[11px] font-black leading-tight">Field 2×/3×</span>
            <span className="text-[9px] font-bold text-[#fde68a] tabular-nums">
              {combinedBets.field > 0 ? formatCompactGc(combinedBets.field) : `+${selectedChip}`}
            </span>
          </button>

          <button
            type="button"
            disabled={rolling || stagedTotal < 1}
            onClick={handleClearStaged}
            className="flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-black text-[var(--text-secondary)] active:scale-[0.97] disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear</span>
          </button>
        </div>

        {/* Row 3: SHOOT DICE CTA */}
        <button
          type="button"
          disabled={rolling}
          onClick={handleShootAction}
          className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Dices className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {rolling
              ? 'Rolling Crimson Dice…'
              : tableTotal >= 1
                ? `SHOOT DICE · ${formatCompactGc(tableTotal)}`
                : `SHOOT DICE (+${selectedChip} Pass)`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="craps-live"
        gameTitle="Craps Live Underground"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default CrapsLiveGame
