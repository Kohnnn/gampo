import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Dices,
  Flame,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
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

const GAME_SLUG = 'bac-bo' as GameSlug
const BASE_RTP_PCT = 98.8

export type BacBoSpotId = 'player' | 'tie' | 'banker'
export type BacBoOutcome = 'player' | 'banker' | 'tie'

type SpotBets = Record<BacBoSpotId, number>

interface BacBoRound {
  id: string
  roundNumber: number
  playerDice: readonly [number, number]
  bankerDice: readonly [number, number]
  playerTotal: number
  bankerTotal: number
  outcome: BacBoOutcome
  tieMultiplier: number
  totalStake: number
  totalReturn: number
  net: number
  receipt: FairnessReceipt
}

interface QuickChipSpec {
  label: string
  amount: number
}

const QUICK_CHIPS: readonly QuickChipSpec[] = [
  { label: '1', amount: 1 },
  { label: '5', amount: 5 },
  { label: '25', amount: 25 },
  { label: '100', amount: 100 },
  { label: '1K', amount: 1_000 },
]

const EMPTY_BETS: SpotBets = {
  player: 0,
  tie: 0,
  banker: 0,
}

const TIE_LADDER = [
  { totals: [2, 12], label: '2 / 12', mult: 88, tier: 'GRAND' },
  { totals: [3, 11], label: '3 / 11', mult: 25, tier: 'ROYAL' },
  { totals: [4, 10], label: '4 / 10', mult: 10, tier: 'HIGH' },
  { totals: [5, 9], label: '5 / 9', mult: 6, tier: 'MID' },
  { totals: [6, 7, 8], label: '6 / 7 / 8', mult: 4, tier: 'CORE' },
] as const

/** Exact Bac Bo Tie payout multiplier for matching 2-dice totals (2..12). */
export function getBacBoTieMultiplier(total: number): number {
  if (total === 2 || total === 12) return 88
  if (total === 3 || total === 11) return 25
  if (total === 4 || total === 10) return 10
  if (total === 5 || total === 9) return 6
  return 4
}

/** Deterministic die face (1..6) mapped cleanly from a Provably Fair roll in [0, 1). */
function rollToDie(roll: number): number {
  const clamped = Math.min(0.999999999, Math.max(0, roll))
  return Math.floor(clamped * 6) + 1
}

/** Verifiable helper using rng.verifyRoll for auditability. */
export function verifyBacBoDie(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
  dieScope: 'p1' | 'b1' | 'p2' | 'b2',
): number {
  return rollToDie(verifyRoll(serverSeed, clientSeed, nonce, `bac-bo:${dieScope}`))
}

const PIP_COORDS: Record<number, ReadonlyArray<readonly [number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
}

interface StudioPipDieProps {
  value: number
  side: 'player' | 'banker'
  shaking: boolean
  revealed: boolean
  tensionPulse?: boolean
  reducedMotion: boolean
  label: string
}

function StudioPipDie({
  value,
  side,
  shaking,
  revealed,
  tensionPulse = false,
  reducedMotion,
  label,
}: StudioPipDieProps) {
  const isPlayer = side === 'player'
  const safeVal = Math.min(6, Math.max(1, Math.round(value)))
  const pips = PIP_COORDS[safeVal] ?? PIP_COORDS[1]

  const faceBg = isPlayer
    ? 'from-[#fff7f7] via-[#ffe4e6] to-[#fecdd3]'
    : 'from-[#f4f9ff] via-[#e0f2fe] to-[#bae6fd]'

  const borderGlow = tensionPulse
    ? 'border-[#fde047] shadow-[0_0_26px_rgba(253,224,71,0.85),0_10px_22px_rgba(0,0,0,0.65)]'
    : revealed
      ? isPlayer
        ? 'border-[#fb7185] shadow-[0_0_20px_rgba(244,63,94,0.55),0_10px_20px_rgba(0,0,0,0.6)]'
        : 'border-[#38bdf8] shadow-[0_0_20px_rgba(56,189,248,0.55),0_10px_20px_rgba(0,0,0,0.6)]'
      : 'border-white/30 shadow-[0_8px_18px_rgba(0,0,0,0.55)]'

  const pipFill =
    safeVal === 1 || safeVal === 4
      ? '#dc2626'
      : isPlayer
        ? '#881337'
        : '#0c4a6e'

  return (
    <div className="flex flex-col items-center gap-1">
      <motion.div
        aria-label={revealed ? `${label}: ${safeVal}` : `${label}: shaking`}
        animate={
          reducedMotion
            ? { scale: revealed ? 1 : 0.96 }
            : shaking
              ? tensionPulse
                ? {
                    x: [-3, 4, -4, 3, -2, 0],
                    y: [-4, 3, -5, 2, -3, 0],
                    rotate: [-14, 16, -12, 14, -8, 0],
                    scale: [1.04, 1.12, 1.02, 1.1, 1.04],
                  }
                : {
                    x: [-4, 5, -5, 4, -3, 0],
                    y: [-5, 4, -6, 3, -4, 0],
                    rotate: [-18, 18, -14, 16, -10, 0],
                    scale: [0.96, 1.05, 0.98, 1.04, 0.96],
                  }
              : revealed
                ? { x: 0, y: 0, rotate: 0, scale: [1.14, 0.97, 1] }
                : { x: 0, y: 0, rotate: 0, scale: 1 }
        }
        transition={
          shaking && !reducedMotion
            ? {
                duration: tensionPulse ? 0.55 : 0.32,
                repeat: Infinity,
                ease: 'easeInOut',
              }
            : { type: 'spring', stiffness: 420, damping: 22 }
        }
        className={`relative grid h-14 w-14 place-items-center rounded-2xl border-2 bg-gradient-to-br sm:h-[68px] sm:w-[68px] ${faceBg} ${borderGlow}`}
      >
        {/* Specular ivory highlight */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-1.5 top-1 h-2.5 rounded-full bg-white/75 blur-[1px]"
        />

        {revealed || !shaking ? (
          <svg viewBox="0 0 100 100" className="h-full w-full p-1" aria-hidden="true">
            {pips.map(([cx, cy], idx) => (
              <g key={idx}>
                <circle cx={cx} cy={cy + 2} r={safeVal === 1 ? 13 : 9.5} fill="rgba(0,0,0,0.18)" />
                <circle cx={cx} cy={cy} r={safeVal === 1 ? 13 : 9.5} fill={pipFill} />
                <circle cx={cx - 2.5} cy={cy - 2.5} r={safeVal === 1 ? 3.4 : 2.2} fill="rgba(255,255,255,0.45)" />
              </g>
            ))}
          </svg>
        ) : (
          <div className="flex flex-col items-center justify-center">
            <span
              className={`text-lg font-black ${
                tensionPulse
                  ? 'text-amber-600'
                  : isPlayer
                    ? 'text-rose-700'
                    : 'text-sky-700'
              }`}
            >
              ?
            </span>
          </div>
        )}
      </motion.div>

      <span className="text-[9px] font-black uppercase tracking-[0.16em] text-slate-400">
        {label}
      </span>
    </div>
  )
}

interface GlassShakerDomeProps {
  side: 'player' | 'banker'
  dice: readonly [number, number]
  revealed: readonly [boolean, boolean]
  shaking: readonly [boolean, boolean]
  tensionDieIndex?: number | null
  isWinner: boolean
  isTie: boolean
  reducedMotion: boolean
}

function GlassShakerDome({
  side,
  dice,
  revealed,
  shaking,
  tensionDieIndex = null,
  isWinner,
  isTie,
  reducedMotion,
}: GlassShakerDomeProps) {
  const isPlayer = side === 'player'
  const shownTotal =
    (revealed[0] ? dice[0] : 0) + (revealed[1] ? dice[1] : 0)
  const anyRevealed = revealed[0] || revealed[1]
  const bothRevealed = revealed[0] && revealed[1]

  const frameClass = isTie
    ? 'border-amber-300/80 shadow-[0_0_34px_rgba(245,196,81,0.38),inset_0_1px_0_rgba(255,255,255,0.2)]'
    : isWinner
      ? isPlayer
        ? 'border-[#fb7185] shadow-[0_0_38px_rgba(244,63,94,0.48),inset_0_1px_0_rgba(255,255,255,0.2)]'
        : 'border-[#38bdf8] shadow-[0_0_38px_rgba(56,189,248,0.48),inset_0_1px_0_rgba(255,255,255,0.2)]'
      : isPlayer
        ? 'border-[#fb7185]/40 shadow-[0_14px_34px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.12)]'
        : 'border-[#38bdf8]/40 shadow-[0_14px_34px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.12)]'

  const domeRadial = isPlayer
    ? 'bg-[radial-gradient(ellipse_at_50%_18%,rgba(251,113,133,0.28),rgba(55,10,24,0.72)_58%,rgba(12,6,14,0.95)_100%)]'
    : 'bg-[radial-gradient(ellipse_at_50%_18%,rgba(56,189,248,0.28),rgba(9,32,62,0.72)_58%,rgba(7,12,24,0.95)_100%)]'

  return (
    <div
      className={`relative flex flex-col items-center overflow-hidden rounded-[24px] border-2 px-3 pt-3 pb-3.5 transition-all duration-300 sm:px-5 sm:pt-4 sm:pb-4 ${domeRadial} ${frameClass}`}
    >
      {/* Glass Dome Overhead Curved Reflection */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-4 top-1.5 h-10 rounded-full bg-gradient-to-b from-white/22 via-white/6 to-transparent blur-[1px]"
      />

      {/* Side Header + Live Total Pill */}
      <div className="relative z-10 flex w-full items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              isPlayer
                ? 'bg-[#fb7185] shadow-[0_0_8px_#fb7185]'
                : 'bg-[#38bdf8] shadow-[0_0_8px_#38bdf8]'
            }`}
          />
          <span
            className={`text-[11px] font-black uppercase tracking-[0.2em] ${
              isPlayer ? 'text-[#fda4af]' : 'text-[#7dd3fc]'
            }`}
          >
            {isPlayer ? 'Player' : 'Banker'}
          </span>
        </div>

        <motion.span
          key={`${side}-total-${shownTotal}-${bothRevealed ? 'f' : 'p'}`}
          initial={reducedMotion ? undefined : { scale: 0.85 }}
          animate={{ scale: 1 }}
          className={`inline-flex min-w-[38px] items-center justify-center rounded-lg border px-2 py-0.5 font-mono text-sm font-black tabular-nums ${
            isTie
              ? 'border-amber-300/80 bg-amber-400/20 text-amber-200'
              : isWinner
                ? 'border-emerald-300/80 bg-emerald-500/20 text-emerald-200'
                : isPlayer
                  ? 'border-[#fb7185]/45 bg-[#2a0a16]/90 text-white'
                  : 'border-[#38bdf8]/45 bg-[#082038]/90 text-white'
          }`}
        >
          {anyRevealed ? shownTotal : '—'}
        </motion.span>
      </div>

      {/* Glass Shaker Pedestal Chamber containing 2 Dice */}
      <div className="relative z-10 mt-3 flex w-full items-center justify-center gap-3 rounded-2xl border border-white/15 bg-black/35 px-3 py-4 shadow-[inset_0_8px_24px_rgba(0,0,0,0.65)] sm:gap-5 sm:py-5">
        {/* Tension aura pulse on Die 4 */}
        {tensionDieIndex !== null && (
          <motion.div
            aria-hidden="true"
            animate={reducedMotion ? undefined : { opacity: [0.25, 0.72, 0.25] }}
            transition={{ duration: 0.65, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute inset-0 rounded-2xl bg-[radial-gradient(circle_at_72%_50%,rgba(253,224,71,0.34),transparent_62%)]"
          />
        )}

        <StudioPipDie
          value={dice[0]}
          side={side}
          shaking={shaking[0]}
          revealed={revealed[0]}
          tensionPulse={tensionDieIndex === 0}
          reducedMotion={reducedMotion}
          label={isPlayer ? 'Die 1' : 'Die 2'}
        />
        <StudioPipDie
          value={dice[1]}
          side={side}
          shaking={shaking[1]}
          revealed={revealed[1]}
          tensionPulse={tensionDieIndex === 1}
          reducedMotion={reducedMotion}
          label={isPlayer ? 'Die 3' : 'Die 4'}
        />
      </div>

      {/* LED Shaker Base Ring */}
      <div
        aria-hidden="true"
        className={`mt-2.5 h-1.5 w-3/4 rounded-full ${
          isTie
            ? 'bg-gradient-to-r from-transparent via-amber-300 to-transparent'
            : isPlayer
              ? 'bg-gradient-to-r from-transparent via-[#fb7185] to-transparent'
              : 'bg-gradient-to-r from-transparent via-[#38bdf8] to-transparent'
        }`}
      />
    </div>
  )
}

export function BacBoLiveGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const [selectedChip, setSelectedChip] = useState<number>(25)
  const [bets, setBets] = useState<SpotBets>(EMPTY_BETS)
  const [lockedBets, setLockedBets] = useState<SpotBets | null>(null)
  const [lastBets, setLastBets] = useState<SpotBets | null>(null)

  const [rolling, setRolling] = useState(false)
  const [tensionActive, setTensionActive] = useState(false)
  const [playerDice, setPlayerDice] = useState<readonly [number, number]>([4, 5])
  const [bankerDice, setBankerDice] = useState<readonly [number, number]>([3, 5])
  const [revealed, setRevealed] = useState<{
    p1: boolean
    b1: boolean
    p2: boolean
    b2: boolean
  }>({ p1: true, b1: true, p2: true, b2: true })

  const [settledOutcome, setSettledOutcome] = useState<BacBoOutcome | null>(null)
  const [settledTieTotal, setSettledTieTotal] = useState<number | null>(null)
  const [roundBanner, setRoundBanner] = useState<{
    headline: string
    subline: string
    tone: 'win' | 'tie' | 'pushback' | 'lose'
  } | null>(null)

  const [rounds, setRounds] = useState<BacBoRound[]>([])
  const [selectedRound, setSelectedRound] = useState<BacBoRound | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(
    'Macau 4-Dice Studio live! Tap Player, Tie, or Banker.',
  )
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const roundSeqRef = useRef(0)
  const winStreakRef = useRef(0)
  const rollingRef = useRef(false)
  rollingRef.current = rolling
  const timersRef = useRef<number[]>([])

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const displayedBets = lockedBets ?? bets
  const totalStaged = useMemo(
    () => round2(bets.player + bets.tie + bets.banker),
    [bets],
  )
  const lastBetsTotal = useMemo(
    () => (lastBets ? round2(lastBets.player + lastBets.tie + lastBets.banker) : 0),
    [lastBets],
  )
  const canRebetAndShake = !rolling && totalStaged < 1 && lastBetsTotal >= 1 && balance >= 1

  // Strict 2.0× Player/Banker & exact tiered Tie paytable (4×..88×) with oddsMode compatibility
  const mainWinMult = useMemo(
    () => (oddsMode === 'strict' ? 2 : oddsPayoutMultiplier(2, 0.988, oddsMode)),
    [oddsMode],
  )

  const addChipToSpot = useCallback(
    (spot: BacBoSpotId) => {
      if (rollingRef.current) return
      const liveBalance = walletStore.getState().balance
      const staged = round2(bets.player + bets.tie + bets.banker)
      const available = round2(Math.max(0, liveBalance - staged))
      if (available < 1) {
        playSound('lose')
        setHostCallout('Bankroll fully staged — shake the domes!')
        return
      }
      const addAmt = round2(Math.min(selectedChip, available))
      triggerHaptic('tap')
      playSound('chip')
      setBets((prev) => ({ ...prev, [spot]: round2(prev[spot] + addAmt) }))
      setSettledOutcome(null)
      setSettledTieTotal(null)
      setRoundBanner(null)
    },
    [bets, selectedChip],
  )

  const clearSpot = useCallback((spot: BacBoSpotId) => {
    if (rollingRef.current) return
    playSound('click')
    setBets((prev) => ({ ...prev, [spot]: 0 }))
  }, [])

  const handleClear = useCallback(() => {
    if (rollingRef.current) return
    playSound('click')
    setBets(EMPTY_BETS)
    setRoundBanner(null)
  }, [])

  const handleDouble = useCallback(() => {
    if (rollingRef.current) return
    const staged = round2(bets.player + bets.tie + bets.banker)
    if (staged < 1) return
    const liveBalance = walletStore.getState().balance
    if (staged * 2 <= liveBalance) {
      playSound('chip')
      setBets({
        player: round2(bets.player * 2),
        tie: round2(bets.tie * 2),
        banker: round2(bets.banker * 2),
      })
    } else if (liveBalance > staged) {
      const ratio = liveBalance / staged
      playSound('chip')
      setBets({
        player: round2(bets.player * ratio),
        tie: round2(bets.tie * ratio),
        banker: round2(bets.banker * ratio),
      })
    } else {
      playSound('lose')
    }
  }, [bets])

  const handleRebet = useCallback(() => {
    if (rollingRef.current || !lastBets) return
    const prevTotal = round2(lastBets.player + lastBets.tie + lastBets.banker)
    if (prevTotal < 1) return
    const liveBalance = walletStore.getState().balance
    if (liveBalance < 1) {
      playSound('lose')
      return
    }
    const scale = prevTotal <= liveBalance ? 1 : liveBalance / prevTotal
    playSound('chip')
    setBets({
      player: round2(lastBets.player * scale),
      tie: round2(lastBets.tie * scale),
      banker: round2(lastBets.banker * scale),
    })
    setSettledOutcome(null)
    setRoundBanner(null)
  }, [lastBets])

  const executeShake = useCallback(
    (activeBets: SpotBets) => {
      if (rollingRef.current) return
      const totalStake = round2(activeBets.player + activeBets.tie + activeBets.banker)
      if (totalStake < 1) {
        playSound('click')
        setHostCallout('Place a chip on Player, Tie, or Banker first!')
        return
      }

      if (!placeStake(totalStake, GAME_SLUG)) {
        playSound('lose')
        setHostCallout('Insufficient GC balance for staged bet.')
        return
      }

      clearTimers()
      setLastBets(activeBets)
      setLockedBets(activeBets)
      setBets(EMPTY_BETS)
      setRolling(true)
      setTensionActive(false)
      setSettledOutcome(null)
      setSettledTieTotal(null)
      setRoundBanner(null)
      setHostMood('deal')
      setHostCallout('Shaking all four studio domes…')

      // Provably Fair 4-die draws via rng.nextRoll (ZERO Math.random)
      const rP1 = nextRoll('bac-bo:p1')
      const rB1 = nextRoll('bac-bo:b1')
      const rP2 = nextRoll('bac-bo:p2')
      const rB2 = nextRoll('bac-bo:b2')

      const p1 = rollToDie(rP1.roll)
      const b1 = rollToDie(rB1.roll)
      const p2 = rollToDie(rP2.roll)
      const b2 = rollToDie(rB2.roll)

      const pTotal = p1 + p2
      const bTotal = b1 + b2
      const outcome: BacBoOutcome =
        pTotal > bTotal ? 'player' : bTotal > pTotal ? 'banker' : 'tie'
      const tieMult = outcome === 'tie' ? getBacBoTieMultiplier(pTotal) : 0

      // Exact Bac Bo payout settlement:
      // - Player wins: 2.0× Player bet
      // - Banker wins: 2.0× Banker bet
      // - Tie: Tie bet pays exact 4×/6×/10×/25×/88×; Player/Banker bets return 0.9× (90% pushback)
      let totalReturn = 0
      if (outcome === 'player') {
        totalReturn = round2(activeBets.player * mainWinMult)
      } else if (outcome === 'banker') {
        totalReturn = round2(activeBets.banker * mainWinMult)
      } else {
        const tiePayout = activeBets.tie * tieMult
        const mainPushback = (activeBets.player + activeBets.banker) * 0.9
        totalReturn = round2(tiePayout + mainPushback)
      }

      const net = round2(totalReturn - totalStake)
      const effectiveMult = totalStake > 0 ? round2(totalReturn / totalStake) : 0

      setPlayerDice([p1, p2])
      setBankerDice([b1, b2])
      setRevealed({ p1: false, b1: false, p2: false, b2: false })

      playSound('diceRoll')
      triggerHaptic('spinKick')

      const fast = storeTurbo || reducedMotion
      const tP1 = fast ? 110 : 420
      const tB1 = fast ? 220 : 860
      const tP2 = fast ? 330 : 1340
      const tTension = fast ? 380 : 1540
      const tB2 = fast ? 520 : 2380

      timersRef.current.push(
        window.setTimeout(() => {
          setRevealed((prev) => ({ ...prev, p1: true }))
          playSound('diceLand')
          triggerHaptic('reelStop')
          setHostCallout(`Player opens with ${p1}!`)
        }, tP1),
      )

      timersRef.current.push(
        window.setTimeout(() => {
          setRevealed((prev) => ({ ...prev, b1: true }))
          playSound('diceLand')
          triggerHaptic('reelStop')
          setHostCallout(`Banker answers with ${b1} · ${p1} vs ${b1}`)
        }, tB1),
      )

      timersRef.current.push(
        window.setTimeout(() => {
          setRevealed((prev) => ({ ...prev, p2: true }))
          playSound('diceLand')
          triggerHaptic('reelStop')
          setHostCallout(`Player locks ${pTotal}! Banker needs ${Math.max(1, pTotal - b1)} to tie…`)
        }, tP2),
      )

      // Dramatic slow-mo tension pulse before Die 4 (Banker Die 2) locks!
      timersRef.current.push(
        window.setTimeout(() => {
          setTensionActive(true)
          setHostMood('tension')
          triggerHaptic('teasePulse')
          playSound('tick')
        }, tTension),
      )

      timersRef.current.push(
        window.setTimeout(() => {
          setTensionActive(false)
          setRevealed({ p1: true, b1: true, p2: true, b2: true })
          playSound('diceLand')
          triggerHaptic('slamStop')

          roundSeqRef.current += 1
          const roundNum = roundSeqRef.current
          const wonTieSpot = outcome === 'tie' && activeBets.tie > 0
          const isPushbackOnly = outcome === 'tie' && activeBets.tie === 0 && totalReturn > 0
          const isNetWin = totalReturn > totalStake

          if (totalReturn > 0) {
            creditReturn(totalReturn, GAME_SLUG, {
              multiplier: effectiveMult,
              outcome,
              playerTotal: pTotal,
              bankerTotal: bTotal,
            })
          }

          if (isNetWin) {
            winStreakRef.current += 1
          } else if (!isPushbackOnly) {
            winStreakRef.current = 0
          }

          const settledRound: BacBoRound = {
            id: `bacbo-${roundNum}-${rB2.nonce}`,
            roundNumber: roundNum,
            playerDice: [p1, p2],
            bankerDice: [b1, b2],
            playerTotal: pTotal,
            bankerTotal: bTotal,
            outcome,
            tieMultiplier: tieMult,
            totalStake,
            totalReturn,
            net,
            receipt: rB2,
          }

          setRounds((prev) => [settledRound, ...prev].slice(0, 60))
          setResults((prev) =>
            [
              {
                id: settledRound.id,
                game: GAME_SLUG,
                stake: totalStake,
                payout: totalReturn,
                net,
                multiplier: effectiveMult,
                won: isNetWin,
                nonce: rB2.nonce,
                roll: rB2.roll,
                fairness: rB2,
                createdAt: Date.now(),
                meta: { outcome, playerTotal: pTotal, bankerTotal: bTotal, tieMultiplier: tieMult },
              },
              ...prev,
            ].slice(0, 40),
          )

          setSettledOutcome(outcome)
          setSettledTieTotal(outcome === 'tie' ? pTotal : null)
          setLockedBets(null)
          setRolling(false)

          if (wonTieSpot) {
            playSound('bigwin')
            triggerHaptic('bigWin')
            setHostMood('bigwin')
            setHostCallout(`TIE ${pTotal}-${bTotal}! ${tieMult}× GOLDEN PAYOUT!`)
            setRoundBanner({
              headline: `TIE ${pTotal}-${bTotal} · ${tieMult}× HIT!`,
              subline: `+${formatCredits(totalReturn)} returned`,
              tone: 'tie',
            })
            setCutIn({
              id: `bacbo-tie-${roundNum}`,
              title: `${tieMult}× TIE HIT!`,
              subtitle: `TOTAL ${pTotal} VS ${bTotal} · +${formatCompactGc(totalReturn)}`,
              badge: tieMult >= 25 ? 'MACAU LEGEND' : 'GOLDEN TIE',
              mascotSrc: '/assets/games/hosts/host-baccarat-win.webp',
              accentHex: '#f5c451',
              secondaryHex: '#9f1239',
              durationMs: 920,
            })
            if (tieMult >= 4 || effectiveMult >= getBigWinThreshold(GAME_SLUG)) {
              setBigWin({
                amount: totalReturn,
                multiplier: Math.max(tieMult, effectiveMult),
                hitContext: `${tieMult}× BAC BO TIE (${pTotal}-${bTotal})`,
                hitSubdetail: `Player [${p1}+${p2}] = Banker [${b1}+${b2}]`,
              })
            }
          } else if (isNetWin) {
            const isStreakCutIn = winStreakRef.current >= 3
            playSound(isStreakCutIn ? 'bigwin' : 'win')
            triggerHaptic(isStreakCutIn ? 'bigWin' : 'win')
            setHostMood(isStreakCutIn ? 'bigwin' : 'win')
            setHostCallout(
              isStreakCutIn
                ? `${winStreakRef.current}× HOT STREAK! ${outcome.toUpperCase()} takes it ${pTotal}-${bTotal}!`
                : `${outcome.toUpperCase()} WINS ${pTotal}-${bTotal}!`,
            )
            setRoundBanner({
              headline: `${outcome.toUpperCase()} WINS ${pTotal}-${bTotal}`,
              subline: `+${formatCredits(totalReturn)} (${effectiveMult.toFixed(2)}×)`,
              tone: 'win',
            })
            if (isStreakCutIn) {
              setCutIn({
                id: `bacbo-streak-${roundNum}`,
                title: `${winStreakRef.current}× STREAK!`,
                subtitle: `${outcome.toUpperCase()} DOMINATES ${pTotal}-${bTotal}`,
                badge: 'MACAU VIP HOT HAND',
                mascotSrc: '/assets/games/hosts/host-baccarat-win.webp',
                accentHex: outcome === 'player' ? '#fb7185' : '#38bdf8',
                secondaryHex: '#1e1b4b',
                durationMs: 840,
              })
            }
          } else if (isPushbackOnly) {
            playSound('chip')
            triggerHaptic('tap')
            setHostMood('idle')
            setHostCallout(`Tie ${pTotal}-${bTotal}! 90% (${formatCompactGc(totalReturn)}) pushed back.`)
            setRoundBanner({
              headline: `TIE ${pTotal}-${bTotal} · 90% PUSHBACK`,
              subline: `${formatCredits(totalReturn)} returned on main bet`,
              tone: 'pushback',
            })
          } else {
            playSound('lose')
            setHostMood('bust')
            setHostCallout(
              outcome === 'tie'
                ? `Tie ${pTotal}-${bTotal}!`
                : `${outcome.toUpperCase()} takes ${pTotal}-${bTotal}. Ready for next shake!`,
            )
            setRoundBanner({
              headline: `${outcome.toUpperCase()} ${pTotal}-${bTotal}`,
              subline: 'Tap a spot or Rebet to shake again',
              tone: 'lose',
            })
          }
        }, tB2),
      )
    },
    [clearTimers, creditReturn, mainWinMult, placeStake, reducedMotion, storeTurbo],
  )

  const handleShakeAction = useCallback(() => {
    if (rollingRef.current) return
    if (totalStaged >= 1) {
      executeShake(bets)
      return
    }
    if (lastBets && lastBetsTotal >= 1) {
      const liveBalance = walletStore.getState().balance
      if (liveBalance < 1) {
        playSound('lose')
        return
      }
      const scale = lastBetsTotal <= liveBalance ? 1 : liveBalance / lastBetsTotal
      executeShake({
        player: round2(lastBets.player * scale),
        tie: round2(lastBets.tie * scale),
        banker: round2(lastBets.banker * scale),
      })
      return
    }
    playSound('click')
    setHostCallout('Select Player, Tie, or Banker to stake chips!')
  }, [bets, executeShake, lastBets, lastBetsTotal, totalStaged])

  useGameSpacebar(handleShakeAction, !rolling && (totalStaged >= 1 || canRebetAndShake))

  const stats = useMemo(() => {
    let p = 0
    let b = 0
    let t = 0
    for (const r of rounds) {
      if (r.outcome === 'player') p += 1
      else if (r.outcome === 'banker') b += 1
      else t += 1
    }
    const total = rounds.length
    return {
      p,
      b,
      t,
      total,
      pPct: total ? Math.round((p / total) * 100) : 44,
      tPct: total ? Math.round((t / total) * 100) : 12,
      bPct: total ? Math.round((b / total) * 100) : 44,
    }
  }, [rounds])

  const playerShaking: readonly [boolean, boolean] = [
    rolling && !revealed.p1,
    rolling && !revealed.p2,
  ]
  const bankerShaking: readonly [boolean, boolean] = [
    rolling && !revealed.b1,
    rolling && !revealed.b2,
  ]

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock results={results}>
      <div className="relative mx-auto w-full max-w-[1160px] overflow-x-clip rounded-2xl border border-[#e5c158]/30 bg-[radial-gradient(ellipse_at_50%_0%,rgba(159,18,57,0.24),transparent_48%),radial-gradient(ellipse_at_85%_20%,rgba(14,116,144,0.22),transparent_48%),linear-gradient(180deg,#0c0d14_0%,#080a10_100%)] p-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.72)] sm:p-4">
        {/* Top Studio Telemetry Ribbon */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e5c158]/20 bg-black/45 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#e5c158]/40 bg-[#e5c158]/12 text-[#fde68a]">
              <Dices className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="text-xs font-black uppercase tracking-[0.16em] text-[#fde68a] sm:text-sm">
                  Bac Bo Live
                </h2>
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-rose-300 ring-1 ring-rose-400/35">
                  Macau Studio
                </span>
              </div>
              <p className="text-[10px] font-semibold text-slate-400">
                4 Glass Shakers · 90% Tie Pushback · Up to 88× Tie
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

        {/* Top Macau Hostess Hana Compact Bar */}
        <div className="mb-3">
          <Live2DTableHost
            hostId="baccarat"
            mood={hostMood}
            callout={hostCallout}
            compact
          />
        </div>

        {/* MAIN 4-DICE SHAKER ARENA: Crimson Player Dome vs Golden VS Lightning vs Sapphire Banker Dome */}
        <div className="relative mb-3 rounded-2xl border border-[#e5c158]/25 bg-[radial-gradient(circle_at_50%_40%,rgba(245,196,81,0.08),transparent_65%),rgba(5,7,12,0.78)] p-3 sm:p-5">
          {/* Out-of-flow floating round settlement ribbon (ZERO layout shift) */}
          <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-3">
            <AnimatePresence>
              {roundBanner && !rolling && (
                <motion.div
                  key={roundBanner.headline}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -10, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2 }}
                  className={`inline-flex flex-col items-center rounded-xl border px-3.5 py-1.5 text-center shadow-2xl backdrop-blur-md ${
                    roundBanner.tone === 'tie'
                      ? 'border-amber-300/80 bg-amber-950/90 text-amber-100 shadow-[0_0_24px_rgba(245,196,81,0.45)]'
                      : roundBanner.tone === 'win'
                        ? 'border-emerald-400/75 bg-emerald-950/90 text-emerald-100 shadow-[0_0_24px_rgba(16,185,129,0.4)]'
                        : roundBanner.tone === 'pushback'
                          ? 'border-sky-300/65 bg-slate-900/92 text-sky-100'
                          : 'border-white/20 bg-slate-950/90 text-slate-200'
                  }`}
                >
                  <span className="text-xs font-black uppercase tracking-wider">
                    {roundBanner.headline}
                  </span>
                  <span className="text-[10px] font-bold opacity-90 tabular-nums">
                    {roundBanner.subline}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-4">
            {/* Crimson Player Glass Shaker Dome */}
            <GlassShakerDome
              side="player"
              dice={playerDice}
              revealed={[revealed.p1, revealed.p2]}
              shaking={playerShaking}
              isWinner={settledOutcome === 'player'}
              isTie={settledOutcome === 'tie'}
              reducedMotion={reducedMotion}
            />

            {/* Golden VS Lightning Center Bridge */}
            <div className="flex flex-row items-center justify-center gap-2 md:flex-col">
              <div className="h-px w-10 bg-gradient-to-r from-transparent via-[#e5c158]/60 to-transparent md:h-10 md:w-px md:bg-gradient-to-b" />
              <motion.div
                animate={
                  tensionActive && !reducedMotion
                    ? { scale: [1, 1.18, 1], rotate: [-4, 4, -4] }
                    : { scale: 1, rotate: 0 }
                }
                transition={
                  tensionActive
                    ? { duration: 0.45, repeat: Infinity }
                    : { duration: 0.2 }
                }
                className={`relative flex h-12 w-12 items-center justify-center rounded-full border-2 shadow-[0_0_24px_rgba(245,196,81,0.45)] sm:h-14 sm:w-14 ${
                  tensionActive
                    ? 'border-[#fef08a] bg-gradient-to-br from-amber-300 via-yellow-400 to-orange-500 text-slate-950'
                    : 'border-[#e5c158]/80 bg-gradient-to-br from-[#2a1f0b] via-[#17120a] to-[#0a0806] text-[#fde68a]'
                }`}
              >
                <Zap
                  aria-hidden="true"
                  className={`pointer-events-none absolute h-7 w-7 opacity-25 ${
                    tensionActive ? 'text-white' : 'text-amber-300'
                  }`}
                />
                <span className="relative text-sm font-black tracking-tight sm:text-base">
                  VS
                </span>
              </motion.div>
              <div className="h-px w-10 bg-gradient-to-r from-transparent via-[#e5c158]/60 to-transparent md:h-10 md:w-px md:bg-gradient-to-b" />
            </div>

            {/* Sapphire Banker Glass Shaker Dome */}
            <GlassShakerDome
              side="banker"
              dice={bankerDice}
              revealed={[revealed.b1, revealed.b2]}
              shaking={bankerShaking}
              tensionDieIndex={tensionActive ? 1 : null}
              isWinner={settledOutcome === 'banker'}
              isTie={settledOutcome === 'tie'}
              reducedMotion={reducedMotion}
            />
          </div>

          {/* Tiered Tie Paytable Strip */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
            <span className="text-[9.5px] font-black uppercase tracking-[0.16em] text-[#e5c158]">
              Tie Ladder:
            </span>
            {TIE_LADDER.map((tier) => {
              const isHit =
                settledOutcome === 'tie' &&
                settledTieTotal !== null &&
                (tier.totals as readonly number[]).includes(settledTieTotal)
              return (
                <span
                  key={tier.label}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-extrabold tabular-nums transition ${
                    isHit
                      ? 'border-amber-200 bg-amber-400/25 text-amber-100 shadow-[0_0_16px_rgba(251,191,36,0.55)]'
                      : tier.mult === 88
                        ? 'border-amber-400/45 bg-amber-500/10 text-amber-200'
                        : 'border-white/10 bg-white/[0.04] text-slate-300'
                  }`}
                >
                  <span className="text-slate-400">{tier.label}</span>
                  <strong className={tier.mult === 88 ? 'text-amber-300' : 'text-white'}>
                    {tier.mult}×
                  </strong>
                </span>
              )
            })}
          </div>
        </div>

        {/* DESKTOP FELT BETTING SPOTS + CHIP RACK + SHAKE CTA (visible md+ and interactive everywhere) */}
        <div className="mb-3 space-y-3 rounded-2xl border border-[#e5c158]/25 bg-[linear-gradient(180deg,rgba(19,21,31,0.92),rgba(10,12,18,0.96))] p-3 sm:p-4">
          {/* 3 Main Felt Bet Spots */}
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {/* PLAYER 2× */}
            <button
              type="button"
              disabled={rolling}
              onClick={() => addChipToSpot('player')}
              onContextMenu={(e) => {
                e.preventDefault()
                clearSpot('player')
              }}
              className={`group relative flex min-h-[104px] flex-col items-center justify-between rounded-2xl border-2 px-2 py-3 text-center transition active:scale-[0.98] disabled:cursor-not-allowed sm:min-h-[124px] sm:px-4 ${
                settledOutcome === 'player'
                  ? 'border-[#fb7185] bg-gradient-to-b from-[#6f122a]/90 to-[#310814]/95 shadow-[0_0_28px_rgba(244,63,94,0.45)]'
                  : displayedBets.player > 0
                    ? 'border-[#fb7185]/85 bg-gradient-to-b from-[#541022]/85 to-[#240710]/95 ring-1 ring-[#fde047]/60'
                    : 'border-[#fb7185]/40 bg-gradient-to-b from-[#390c18]/80 to-[#19060c]/90 hover:border-[#fb7185]/80'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-wider">
                <span className="text-[#fda4af]">Player</span>
                <span className="rounded bg-black/40 px-1.5 py-0.5 text-[#fde68a] tabular-nums">
                  {mainWinMult.toFixed(mainWinMult === 2 ? 0 : 2)}×
                </span>
              </div>

              <div className="my-1 flex min-h-[38px] items-center justify-center">
                {displayedBets.player > 0 ? (
                  <ChipStack
                    value={chipDenominationForAmount(displayedBets.player)}
                    count={Math.min(4, Math.max(1, Math.ceil(displayedBets.player / chipDenominationForAmount(displayedBets.player))))}
                    size="sm"
                    label={formatCompactGc(displayedBets.player, false)}
                  />
                ) : (
                  <span className="text-[11px] font-bold text-[#fda4af]/65">
                    Tap to Bet
                  </span>
                )}
              </div>

              <span className="text-[9.5px] font-semibold text-slate-300/80">
                90% Pushback on Tie
              </span>
            </button>

            {/* TIE 4×–88× */}
            <button
              type="button"
              disabled={rolling}
              onClick={() => addChipToSpot('tie')}
              onContextMenu={(e) => {
                e.preventDefault()
                clearSpot('tie')
              }}
              className={`group relative flex min-h-[104px] flex-col items-center justify-between rounded-2xl border-2 px-2 py-3 text-center transition active:scale-[0.98] disabled:cursor-not-allowed sm:min-h-[124px] sm:px-4 ${
                settledOutcome === 'tie'
                  ? 'border-amber-300 bg-gradient-to-b from-[#664509]/92 to-[#2a1a05]/95 shadow-[0_0_30px_rgba(245,196,81,0.5)]'
                  : displayedBets.tie > 0
                    ? 'border-amber-300/85 bg-gradient-to-b from-[#4c3309]/85 to-[#201405]/95 ring-1 ring-amber-200/70'
                    : 'border-[#e5c158]/40 bg-gradient-to-b from-[#2f2008]/80 to-[#150e04]/90 hover:border-amber-300/80'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-wider">
                <span className="text-amber-200">Tie</span>
                <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-amber-200 tabular-nums">
                  Up to 88×
                </span>
              </div>

              <div className="my-1 flex min-h-[38px] items-center justify-center">
                {displayedBets.tie > 0 ? (
                  <ChipStack
                    value={chipDenominationForAmount(displayedBets.tie)}
                    count={Math.min(4, Math.max(1, Math.ceil(displayedBets.tie / chipDenominationForAmount(displayedBets.tie))))}
                    size="sm"
                    label={formatCompactGc(displayedBets.tie, false)}
                  />
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-200/75">
                    <Sparkles className="h-3 w-3" />
                    4× – 88×
                  </span>
                )}
              </div>

              <span className="text-[9.5px] font-semibold text-amber-200/75">
                2 or 12 Pays 88×
              </span>
            </button>

            {/* BANKER 2× */}
            <button
              type="button"
              disabled={rolling}
              onClick={() => addChipToSpot('banker')}
              onContextMenu={(e) => {
                e.preventDefault()
                clearSpot('banker')
              }}
              className={`group relative flex min-h-[104px] flex-col items-center justify-between rounded-2xl border-2 px-2 py-3 text-center transition active:scale-[0.98] disabled:cursor-not-allowed sm:min-h-[124px] sm:px-4 ${
                settledOutcome === 'banker'
                  ? 'border-[#38bdf8] bg-gradient-to-b from-[#0b4a78]/90 to-[#06223b]/95 shadow-[0_0_28px_rgba(56,189,248,0.45)]'
                  : displayedBets.banker > 0
                    ? 'border-[#38bdf8]/85 bg-gradient-to-b from-[#0a3c63]/85 to-[#061c30]/95 ring-1 ring-[#fde047]/60'
                    : 'border-[#38bdf8]/40 bg-gradient-to-b from-[#092944]/80 to-[#051422]/90 hover:border-[#38bdf8]/80'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-wider">
                <span className="text-[#7dd3fc]">Banker</span>
                <span className="rounded bg-black/40 px-1.5 py-0.5 text-[#fde68a] tabular-nums">
                  {mainWinMult.toFixed(mainWinMult === 2 ? 0 : 2)}×
                </span>
              </div>

              <div className="my-1 flex min-h-[38px] items-center justify-center">
                {displayedBets.banker > 0 ? (
                  <ChipStack
                    value={chipDenominationForAmount(displayedBets.banker)}
                    count={Math.min(4, Math.max(1, Math.ceil(displayedBets.banker / chipDenominationForAmount(displayedBets.banker))))}
                    size="sm"
                    label={formatCompactGc(displayedBets.banker, false)}
                  />
                ) : (
                  <span className="text-[11px] font-bold text-[#7dd3fc]/65">
                    Tap to Bet
                  </span>
                )}
              </div>

              <span className="text-[9.5px] font-semibold text-slate-300/80">
                90% Pushback on Tie
              </span>
            </button>
          </div>

          {/* Desktop Action Console (hidden on < md because Sticky Mobile Thumb Bar owns phone ergonomics) */}
          <div className="hidden flex-wrap items-center justify-between gap-3 pt-1 md:flex">
            {/* Quick Chip Pills (1 | 5 | 25 | 100 | 1K) */}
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
                        : 'border-white/12 bg-white/[0.04] text-slate-200 hover:border-white/30 hover:text-white'
                    }`}
                  >
                    {chip.label}
                  </button>
                )
              })}
            </div>

            {/* Utility Controls + Giant Shake Dice CTA */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={rolling || totalStaged < 1}
                onClick={handleClear}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
              <button
                type="button"
                disabled={rolling || !lastBets || lastBetsTotal < 1}
                onClick={handleRebet}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Rebet
              </button>
              <button
                type="button"
                disabled={rolling || totalStaged < 1}
                onClick={handleDouble}
                className="inline-flex h-10 items-center rounded-xl border border-white/12 bg-white/[0.04] px-3 text-xs font-black text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                2×
              </button>
              <button
                type="button"
                disabled={rolling || (totalStaged < 1 && !canRebetAndShake)}
                onClick={handleShakeAction}
                className="gampo-cta-primary inline-flex h-11 min-w-[180px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
              >
                <Flame className="h-4 w-4 fill-current" />
                <span>
                  {rolling
                    ? 'Shaking…'
                    : totalStaged >= 1
                      ? `Shake Dice · ${formatCompactGc(totalStaged)}`
                      : canRebetAndShake
                        ? `Rebet & Shake`
                        : 'Shake Dice'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* LIVE BEAD PLATE & DISTRIBUTION HISTORY STRIP */}
        <div className="rounded-2xl border border-[#e5c158]/20 bg-black/45 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#fde68a]">
                Live Bead Plate
              </span>
              <span className="text-[10px] font-semibold text-slate-400 tabular-nums">
                {stats.total} {stats.total === 1 ? 'round' : 'rounds'}
              </span>
            </div>

            <div className="flex items-center gap-2 text-[10px] font-extrabold tabular-nums">
              <span className="text-[#fda4af]">P {stats.pPct}%</span>
              <span className="text-amber-300">T {stats.tPct}%</span>
              <span className="text-[#7dd3fc]">B {stats.bPct}%</span>
            </div>
          </div>

          {/* Distribution Ratio Bar */}
          <div className="mb-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full bg-[#f43f5e] transition-all duration-300"
              style={{ width: `${stats.pPct}%` }}
            />
            <div
              className="h-full bg-amber-400 transition-all duration-300"
              style={{ width: `${stats.tPct}%` }}
            />
            <div
              className="h-full bg-[#38bdf8] transition-all duration-300"
              style={{ width: `${stats.bPct}%` }}
            />
          </div>

          {/* Bead Plate Pills (P crimson, B sapphire, T gold) */}
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
            {rounds.length === 0 ? (
              <span className="text-[11px] font-medium text-slate-400">
                Shake the studio domes to populate the Macau Bead Plate.
              </span>
            ) : (
              rounds.slice(0, 32).map((r) => {
                const badgeClass =
                  r.outcome === 'player'
                    ? 'border-[#fb7185]/70 bg-[#dc2647] text-white'
                    : r.outcome === 'banker'
                      ? 'border-[#7dd3fc]/70 bg-[#0284c7] text-white'
                      : 'border-amber-200 bg-amber-400 text-slate-950'
                const letter =
                  r.outcome === 'player' ? 'P' : r.outcome === 'banker' ? 'B' : 'T'
                const selected = selectedRound?.id === r.id
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRound(selected ? null : r)}
                    title={`#${r.roundNumber}: Player [${r.playerDice[0]}+${r.playerDice[1]}=${r.playerTotal}] vs Banker [${r.bankerDice[0]}+${r.bankerDice[1]}=${r.bankerTotal}]`}
                    className={`flex h-7 w-7 shrink-0 flex-col items-center justify-center rounded-full border text-[10px] font-black leading-none transition hover:scale-110 ${badgeClass} ${
                      selected ? 'ring-2 ring-[#fde047]' : ''
                    }`}
                  >
                    <span>{letter}</span>
                    <span className="text-[7px] opacity-85 tabular-nums">
                      {r.outcome === 'player'
                        ? r.playerTotal
                        : r.outcome === 'banker'
                          ? r.bankerTotal
                          : `${r.tieMultiplier}×`}
                    </span>
                  </button>
                )
              })
            )}
          </div>

          {selectedRound && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-slate-200 tabular-nums">
              <span>
                Round #{selectedRound.roundNumber}: Player{' '}
                <strong className="text-[#fda4af]">
                  [{selectedRound.playerDice[0]}+{selectedRound.playerDice[1]}={selectedRound.playerTotal}]
                </strong>{' '}
                vs Banker{' '}
                <strong className="text-[#7dd3fc]">
                  [{selectedRound.bankerDice[0]}+{selectedRound.bankerDice[1]}={selectedRound.bankerTotal}]
                </strong>
              </span>
              <span className="font-bold text-amber-300">
                Nonce #{selectedRound.receipt.nonce}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* STICKY < md MOBILE THUMB BAR */}
      <div
        data-mobile-show-dock="true"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        {/* Row 1: Quick Chip Pills (1 | 5 | 25 | 100 | 1K) + Clear */}
        <div className="flex items-center gap-1">
          <div className="grid min-w-0 flex-1 grid-cols-5 gap-1" role="group" aria-label="Quick chip pills">
            {QUICK_CHIPS.map((chip) => {
              const active = selectedChip === chip.amount
              return (
                <button
                  key={`m-${chip.label}`}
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
          {totalStaged > 0 && (
            <button
              type="button"
              disabled={rolling}
              onClick={handleClear}
              aria-label="Clear bets"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Row 2: 1-Tap Player 2× | Tie 88× | Banker 2× Bet Spots */}
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              {
                id: 'player' as const,
                label: 'Player 2×',
                amt: displayedBets.player,
                cls: 'border-[#fb7185]/70 bg-[#5d1025]/90 text-[#ffe4e6]',
              },
              {
                id: 'tie' as const,
                label: 'Tie 88×',
                amt: displayedBets.tie,
                cls: 'border-amber-400/70 bg-[#4e3108]/90 text-amber-100',
              },
              {
                id: 'banker' as const,
                label: 'Banker 2×',
                amt: displayedBets.banker,
                cls: 'border-[#38bdf8]/70 bg-[#08385e]/90 text-[#e0f2fe]',
              },
            ] as const
          ).map((spot) => (
            <button
              key={`mob-${spot.id}`}
              type="button"
              disabled={rolling}
              onClick={() => addChipToSpot(spot.id)}
              className={`flex min-h-[42px] flex-col items-center justify-center rounded-xl border px-1.5 py-1 text-center transition active:scale-[0.97] disabled:opacity-45 ${spot.cls} ${
                spot.amt > 0 ? 'ring-1 ring-[#fde047]' : ''
              }`}
            >
              <span className="text-[11px] font-black leading-tight">{spot.label}</span>
              <span className="text-[9.5px] font-bold text-[#fde047] tabular-nums">
                {spot.amt > 0 ? formatCompactGc(spot.amt) : `+${selectedChip}`}
              </span>
            </button>
          ))}
        </div>

        {/* Row 3: Giant Shake Dice CTA */}
        <button
          type="button"
          disabled={rolling || (totalStaged < 1 && !canRebetAndShake)}
          onClick={handleShakeAction}
          className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Flame className="h-4 w-4 shrink-0 fill-current" />
          <span className="truncate">
            {rolling
              ? 'Shaking Domes…'
              : totalStaged >= 1
                ? `Shake Dice · ${formatCompactGc(totalStaged)}`
                : canRebetAndShake
                  ? `Rebet & Shake · ${formatCompactGc(Math.min(balance, lastBetsTotal))}`
                  : 'Shake Dice'}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="bac-bo"
        gameTitle="Bac Bo Live"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default BacBoLiveGame
