import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ArrowUpRight,
  Compass,
  Flame,
  Play,
  Shield,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Zap,
} from 'lucide-react'
import { playSound } from '../../core/audio'
import { bountyStore } from '../../core/bountyStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import { nextRoll, verifyRoll } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore } from '../../core/walletStore'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'

type BallKind = 'green' | 'red' | 'gold'
type FlightPhase = 'boarding' | 'drawing' | 'decision' | 'settled'
type SettlementOutcome = 'cashout' | 'summit' | 'crash'

interface DrawnBallRecord {
  id: number
  kind: BallKind
  rungAfter: number
  multAfter: number
  note: string
}

interface SettledFlightSummary {
  id: string
  outcome: SettlementOutcome
  stake: number
  totalPayout: number
  net: number
  peakRung: number
  peakMult: number
  shieldUnlocked: boolean
  ballsDrawn: number
}

const GAME_SLUG = 'sky-blimp' as GameSlug
const ASSET_CACHE_BUST = '?v=2110'

const UNSHIELDED_LADDER: readonly number[] = [
  1.2, 1.5, 2.0, 2.7, 3.6, 5.0, 7.0, 10.0, 14.5, 21.0,
  32.0, 50.0, 80.0, 130.0, 220.0, 400.0, 800.0, 1800.0, 5000.0, 18000.0,
]

const SHIELDED_LADDER: readonly number[] = [
  1.5, 2.0, 2.8, 4.0, 5.8, 8.5, 12.5, 19.0, 29.0, 45.0,
  72.0, 120.0, 200.0, 350.0, 620.0, 1150.0, 2400.0, 6000.0, 16000.0, 50000.0,
]

const QUICK_CHIPS: ReadonlyArray<{ label: string; amount: number }> = [
  { label: '1', amount: 1 },
  { label: '5', amount: 5 },
  { label: '25', amount: 25 },
  { label: '100', amount: 100 },
  { label: '1K', amount: 1000 },
]

// 28-ball studio glass blower composition: 19 Green Climb, 8 Red Crash, 1 Gold Shield
const BASE_BLOWER_DECK: readonly BallKind[] = [
  ...Array.from({ length: 19 }, () => 'green' as const),
  ...Array.from({ length: 8 }, () => 'red' as const),
  'gold',
]

// Deterministic decorative tumbling balls inside the glass blower (zero Math.random())
const CHAMBER_BALLS: ReadonlyArray<{
  kind: BallKind
  leftPct: number
  topPct: number
  delaySec: number
  durationSec: number
}> = [
  { kind: 'green', leftPct: 16, topPct: 68, delaySec: 0.0, durationSec: 1.5 },
  { kind: 'green', leftPct: 32, topPct: 54, delaySec: 0.2, durationSec: 1.7 },
  { kind: 'red', leftPct: 48, topPct: 72, delaySec: 0.1, durationSec: 1.6 },
  { kind: 'green', leftPct: 64, topPct: 60, delaySec: 0.35, durationSec: 1.45 },
  { kind: 'gold', leftPct: 50, topPct: 36, delaySec: 0.15, durationSec: 1.85 },
  { kind: 'red', leftPct: 76, topPct: 68, delaySec: 0.28, durationSec: 1.55 },
  { kind: 'green', leftPct: 24, topPct: 38, delaySec: 0.42, durationSec: 1.65 },
  { kind: 'green', leftPct: 70, topPct: 38, delaySec: 0.08, durationSec: 1.72 },
]

function buildShuffledDeck(receipt: FairnessReceipt): BallKind[] {
  const deck = [...BASE_BLOWER_DECK]
  const seed = receipt.digest || `${receipt.serverSeedHash}:${receipt.clientSeed}:${receipt.nonce}`
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const unit = verifyRoll(seed, 'sky-blimp-deck', i, 'sky-blimp')
    const swap = Math.floor(unit * (i + 1)) % (i + 1)
    const tmp = deck[i]
    deck[i] = deck[swap]
    deck[swap] = tmp
  }
  return deck
}

function formatLadderMult(mult: number): string {
  if (mult >= 1000) {
    return `${mult.toLocaleString('en-US', { maximumFractionDigits: 0 })}×`
  }
  return `${Number.isInteger(mult) ? mult.toFixed(0) : mult.toFixed(1)}×`
}

export function SkyBlimpLiveGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const storeReduced = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const pushToast = useWalletStore((s) => s.pushToast)
  const osReduced = useReducedMotion()
  const reducedMotion = Boolean(osReduced || storeReduced)

  const [stake, setStake] = useState(25)
  const [phase, setPhase] = useState<FlightPhase>('boarding')
  const [deck, setDeck] = useState<BallKind[]>([])
  const [drawCursor, setDrawCursor] = useState(0)
  const [currentRung, setCurrentRung] = useState(0)
  const [shieldActive, setShieldActive] = useState(false)
  const [shieldBoosted, setShieldBoosted] = useState(false)
  const [shieldCrackFlash, setShieldCrackFlash] = useState(false)
  const [remainingStake, setRemainingStake] = useState(0)
  const [initialStake, setInitialStake] = useState(0)
  const [lockedPayoutGc, setLockedPayoutGc] = useState(0)
  const [drawnBalls, setDrawnBalls] = useState<DrawnBallRecord[]>([])
  const [lastBall, setLastBall] = useState<DrawnBallRecord | null>(null)
  const [settledSummary, setSettledSummary] = useState<SettledFlightSummary | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>('BOARD THE SKY BLIMP!')
  const [cutInPayload, setCutInPayload] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext: string
    hitSubdetail: string
  } | null>(null)

  const receiptRef = useRef<FairnessReceipt | null>(null)
  const drawTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const crackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cutInSeqRef = useRef(0)

  // Live refs so asynchronous draw completion always reads consistent state
  const flightRef = useRef({
    deck: [] as BallKind[],
    drawCursor: 0,
    currentRung: 0,
    shieldActive: false,
    shieldBoosted: false,
    remainingStake: 0,
    initialStake: 0,
    lockedPayoutGc: 0,
    ballSeq: 0,
  })

  useEffect(() => {
    return () => {
      if (drawTimerRef.current) clearTimeout(drawTimerRef.current)
      if (crackTimerRef.current) clearTimeout(crackTimerRef.current)
    }
  }, [])

  const activeLadder = shieldBoosted ? SHIELDED_LADDER : UNSHIELDED_LADDER
  const currentMult = currentRung > 0 ? activeLadder[currentRung - 1] : 1
  const nextRungMult = currentRung < 20 ? activeLadder[currentRung] : activeLadder[19]
  const livePositionGc = round2(remainingStake * currentMult)
  const halfCashoutGc = round2(round2(remainingStake / 2) * currentMult)

  const remainingCounts = useMemo(() => {
    if (phase === 'boarding' || deck.length === 0) {
      return { green: 19, gold: 1, red: 8, total: 28 }
    }
    let green = 0
    let gold = 0
    let red = 0
    for (let i = drawCursor; i < deck.length; i += 1) {
      const b = deck[i]
      if (b === 'green') green += 1
      else if (b === 'gold') gold += 1
      else red += 1
    }
    return { green, gold, red, total: Math.max(0, green + gold + red) }
  }, [deck, drawCursor, phase])

  const greenPct = remainingCounts.total > 0 ? (remainingCounts.green / remainingCounts.total) * 100 : 0
  const goldPct = remainingCounts.total > 0 ? (remainingCounts.gold / remainingCounts.total) * 100 : 0
  const redPct = remainingCounts.total > 0 ? (remainingCounts.red / remainingCounts.total) * 100 : 0

  const finalizeFlight = useCallback(
    (
      outcome: SettlementOutcome,
      totalPayout: number,
      peakRung: number,
      peakMult: number,
      ballsDrawnCount: number,
    ) => {
      const receipt = receiptRef.current ?? nextRoll(GAME_SLUG)
      const roundStake = flightRef.current.initialStake
      const payout = round2(totalPayout)
      const net = round2(payout - roundStake)
      const effectiveMult = roundStake > 0 ? round2(payout / roundStake) : 0

      const record: BetResult = {
        id: `sky-blimp-${Date.now().toString(36)}-${receipt.nonce}`,
        game: GAME_SLUG,
        stake: roundStake,
        payout,
        net,
        multiplier: effectiveMult,
        won: payout > 0,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: {
          outcome,
          peakRung,
          peakMult,
          shieldUnlocked: flightRef.current.shieldBoosted,
          ballsDrawn: ballsDrawnCount,
        },
      }
      setResults((prev) => [record, ...prev].slice(0, 40))
      setSettledSummary({
        id: record.id,
        outcome,
        stake: roundStake,
        totalPayout: payout,
        net,
        peakRung,
        peakMult,
        shieldUnlocked: flightRef.current.shieldBoosted,
        ballsDrawn: ballsDrawnCount,
      })
      setPhase('settled')
    },
    [],
  )

  const executeDrawBall = useCallback(() => {
    const f = flightRef.current
    if (f.drawCursor >= f.deck.length) return

    setPhase('drawing')
    setHostMood('deal')
    setHostCallout('BLOWER SPINNING…')
    playSound('upgraderTick', { rate: 1.05 })
    triggerHaptic('tap')

    const delayMs = reducedMotion ? 90 : turboMode ? 180 : 420
    if (drawTimerRef.current) clearTimeout(drawTimerRef.current)

    drawTimerRef.current = setTimeout(() => {
      drawTimerRef.current = null
      const live = flightRef.current
      const ball = live.deck[live.drawCursor]
      if (!ball) return

      live.drawCursor += 1
      live.ballSeq += 1
      setDrawCursor(live.drawCursor)

      if (ball === 'green') {
        const nextRung = Math.min(20, live.currentRung + 1)
        const ladder = live.shieldBoosted ? SHIELDED_LADDER : UNSHIELDED_LADDER
        const nextMult = ladder[nextRung - 1]
        live.currentRung = nextRung

        const entry: DrawnBallRecord = {
          id: live.ballSeq,
          kind: 'green',
          rungAfter: nextRung,
          multAfter: nextMult,
          note: `CLIMB RUNG ${nextRung} · ${formatLadderMult(nextMult)}`,
        }
        setCurrentRung(nextRung)
        setLastBall(entry)
        setDrawnBalls((prev) => [entry, ...prev].slice(0, 20))

        bountyStore.getState().recordBountyProgress('sky-blimp', {
          rungs: nextRung,
          multiplier: nextMult,
        })

        playSound('slotHoldFill', {
          step: Math.min(10, Math.ceil(nextRung / 2)),
          rate: Math.min(1.65, 0.92 + nextRung * 0.036),
        })
        triggerHaptic(nextRung >= 10 ? 'bigWin' : 'win')

        if (nextRung >= 20) {
          // Summit reached — auto cash-out 100% remaining position at 18,000× / 50,000×!
          const summitCash = round2(live.remainingStake * nextMult)
          creditReturn(summitCash, GAME_SLUG, {
            action: 'summit-cashout',
            rung: nextRung,
            multiplier: nextMult,
          })
          const totalReturn = round2(live.lockedPayoutGc + summitCash)
          live.lockedPayoutGc = totalReturn
          live.remainingStake = 0
          setLockedPayoutGc(totalReturn)
          setRemainingStake(0)
          setHostMood('bigwin')
          setHostCallout(`SUMMIT ${formatLadderMult(nextMult)}!`)
          playSound('slotJackpot')
          triggerHaptic('bigWin')
          setBigWin({
            amount: totalReturn,
            multiplier: nextMult,
            hitContext: `SKY BLIMP SUMMIT · RUNG 20 (${formatLadderMult(nextMult)})`,
            hitSubdetail: live.shieldBoosted
              ? 'Golden Shield 50,000× Paytable Summit!'
              : 'All 20 Altitude Rungs Cleared!',
          })
          finalizeFlight('summit', totalReturn, nextRung, nextMult, live.drawCursor)
          return
        }

        setHostMood(nextRung >= 10 ? 'bigwin' : nextRung >= 5 ? 'tension' : 'win')
        setHostCallout(`GREEN BALL! RUNG ${nextRung} · ${formatLadderMult(nextMult)}`)
        setPhase('decision')
        return
      }

      if (ball === 'gold') {
        live.shieldActive = true
        live.shieldBoosted = true
        const boostedMult = live.currentRung > 0 ? SHIELDED_LADDER[live.currentRung - 1] : 1

        const entry: DrawnBallRecord = {
          id: live.ballSeq,
          kind: 'gold',
          rungAfter: live.currentRung,
          multAfter: boostedMult,
          note: 'GOLD SHIELD · 50,000× LADDER UNLOCKED!',
        }
        setShieldActive(true)
        setShieldBoosted(true)
        setLastBall(entry)
        setDrawnBalls((prev) => [entry, ...prev].slice(0, 20))

        if (live.currentRung > 0) {
          bountyStore.getState().recordBountyProgress('sky-blimp', {
            rungs: live.currentRung,
            multiplier: boostedMult,
          })
        }

        playSound('slotJackpot')
        triggerHaptic('scatter')
        cutInSeqRef.current += 1
        setCutInPayload({
          id: `sky-blimp-gold-${cutInSeqRef.current}`,
          title: 'GOLDEN SHIELD!',
          subtitle: 'CRASH SHIELD ACTIVE · 50,000× LADDER UNLOCKED',
          badge: 'GOLD BALL · NOVA STUDIO',
          mascotSrc: `/assets/games/hosts/host-gameshow-win.webp${ASSET_CACHE_BUST}`,
          accentHex: '#f5c451',
          secondaryHex: '#065f46',
          durationMs: 920,
        })
        setHostMood('bigwin')
        setHostCallout('GOLD SHIELD ACTIVE · 50,000× UNLOCKED!')
        setPhase('decision')
        return
      }

      // Red Ball!
      const ladder = live.shieldBoosted ? SHIELDED_LADDER : UNSHIELDED_LADDER
      const heldMult = live.currentRung > 0 ? ladder[live.currentRung - 1] : 1

      if (live.shieldActive) {
        live.shieldActive = false
        setShieldActive(false)
        setShieldCrackFlash(true)
        if (crackTimerRef.current) clearTimeout(crackTimerRef.current)
        crackTimerRef.current = setTimeout(() => {
          crackTimerRef.current = null
          setShieldCrackFlash(false)
        }, 900)

        const entry: DrawnBallRecord = {
          id: live.ballSeq,
          kind: 'red',
          rungAfter: live.currentRung,
          multAfter: heldMult,
          note: 'SHIELD ABSORBED RED CRASH!',
        }
        setLastBall(entry)
        setDrawnBalls((prev) => [entry, ...prev].slice(0, 20))
        playSound('explode')
        triggerHaptic('slamStop')
        setHostMood('tension')
        setHostCallout('SHIELD CRACKED! STILL AIRBORNE!')
        setPhase('decision')
        return
      }

      // Unshielded Red Ball -> Crash & Settle!
      const entry: DrawnBallRecord = {
        id: live.ballSeq,
        kind: 'red',
        rungAfter: live.currentRung,
        multAfter: 0,
        note: 'RED BALL · BLIMP CRASHED!',
      }
      setLastBall(entry)
      setDrawnBalls((prev) => [entry, ...prev].slice(0, 20))
      live.remainingStake = 0
      setRemainingStake(0)
      playSound('explode')
      playSound('lose')
      triggerHaptic('mineBoom')
      setHostMood('bust')
      setHostCallout(
        live.lockedPayoutGc > 0
          ? `CRASHED! BANKED ${formatCredits(live.lockedPayoutGc)}`
          : 'RED BALL! BLIMP CRASHED!',
      )
      finalizeFlight('crash', live.lockedPayoutGc, live.currentRung, heldMult, live.drawCursor)
    }, delayMs)
  }, [creditReturn, finalizeFlight, reducedMotion, turboMode])

  const handleBoardBlimp = useCallback(() => {
    if (phase !== 'boarding' && phase !== 'settled') return
    const bet = round2(Math.max(1, stake))
    if (!placeStake(bet, GAME_SLUG)) {
      playSound('lose')
      pushToast({
        id: `sky-blimp-bal-${Date.now()}`,
        title: 'Insufficient Virtual GC',
        message: 'Lower your boarding stake or refill Virtual GC from the wallet.',
        tone: 'warning',
        createdAt: Date.now(),
      })
      return
    }

    setBigWin(null)
    setSettledSummary(null)
    setShieldCrackFlash(false)

    const receipt = nextRoll(GAME_SLUG)
    receiptRef.current = receipt
    const shuffled = buildShuffledDeck(receipt)

    flightRef.current = {
      deck: shuffled,
      drawCursor: 0,
      currentRung: 0,
      shieldActive: false,
      shieldBoosted: false,
      remainingStake: bet,
      initialStake: bet,
      lockedPayoutGc: 0,
      ballSeq: 0,
    }

    setDeck(shuffled)
    setDrawCursor(0)
    setCurrentRung(0)
    setShieldActive(false)
    setShieldBoosted(false)
    setRemainingStake(bet)
    setInitialStake(bet)
    setLockedPayoutGc(0)
    setDrawnBalls([])
    setLastBall(null)
    playSound('jetTakeoff')
    triggerHaptic('spinKick')
    executeDrawBall()
  }, [executeDrawBall, phase, placeStake, pushToast, stake])

  const handleContinue = useCallback(() => {
    if (phase !== 'decision') return
    executeDrawBall()
  }, [executeDrawBall, phase])

  const handleTakeHalf = useCallback(() => {
    if (phase !== 'decision') return
    const live = flightRef.current
    if (live.currentRung <= 0 || live.remainingStake < 0.02) return

    const ladder = live.shieldBoosted ? SHIELDED_LADDER : UNSHIELDED_LADDER
    const mult = ladder[live.currentRung - 1]
    const halfStake = round2(live.remainingStake / 2)
    const nextRemain = round2(live.remainingStake - halfStake)
    const cashGc = round2(halfStake * mult)

    creditReturn(cashGc, GAME_SLUG, {
      action: 'take-half',
      rung: live.currentRung,
      multiplier: mult,
    })

    live.remainingStake = nextRemain
    live.lockedPayoutGc = round2(live.lockedPayoutGc + cashGc)
    setRemainingStake(live.remainingStake)
    setLockedPayoutGc(live.lockedPayoutGc)

    bountyStore.getState().recordBountyProgress('sky-blimp', {
      rungs: live.currentRung,
      multiplier: mult,
    })

    playSound('cashout')
    triggerHaptic('cashout')
    setHostMood('win')
    setHostCallout(`LOCKED ${formatCredits(cashGc)} · FLYING ON!`)

    // Automatically continue flight with remaining 50%!
    executeDrawBall()
  }, [creditReturn, executeDrawBall, phase])

  const handleTakeAll = useCallback(() => {
    if (phase !== 'decision') return
    const live = flightRef.current
    if (live.currentRung <= 0 || live.remainingStake <= 0) return

    const ladder = live.shieldBoosted ? SHIELDED_LADDER : UNSHIELDED_LADDER
    const mult = ladder[live.currentRung - 1]
    const cashGc = round2(live.remainingStake * mult)
    creditReturn(cashGc, GAME_SLUG, {
      action: 'take-all',
      rung: live.currentRung,
      multiplier: mult,
    })

    const totalReturn = round2(live.lockedPayoutGc + cashGc)
    live.lockedPayoutGc = totalReturn
    live.remainingStake = 0
    setLockedPayoutGc(totalReturn)
    setRemainingStake(0)

    bountyStore.getState().recordBountyProgress('sky-blimp', {
      rungs: live.currentRung,
      multiplier: mult,
    })

    const isBig = mult >= 10
    playSound(isBig ? 'bigwin' : 'cashout')
    triggerHaptic(isBig ? 'bigWin' : 'cashout')
    setHostMood(isBig ? 'bigwin' : 'win')
    setHostCallout(`CASHED OUT ${formatLadderMult(mult)} · ${formatCredits(totalReturn)}!`)

    if (isBig) {
      setBigWin({
        amount: totalReturn,
        multiplier: mult,
        hitContext: `SKY BLIMP LIVE · RUNG ${live.currentRung} (${formatLadderMult(mult)})`,
        hitSubdetail: live.shieldBoosted
          ? `Golden Shield Boosted Flight · ${live.drawCursor} Balls Drawn`
          : `${live.drawCursor} Studio Blower Balls Drawn`,
      })
    }

    finalizeFlight('cashout', totalReturn, live.currentRung, mult, live.drawCursor)
  }, [creditReturn, finalizeFlight, phase])

  useGameSpacebar(() => {
    if (phase === 'boarding' || phase === 'settled') {
      handleBoardBlimp()
    } else if (phase === 'decision') {
      handleContinue()
    }
  }, phase !== 'drawing')

  const isInFlight = phase === 'drawing' || phase === 'decision'
  const canTakeProfit = phase === 'decision' && currentRung >= 1 && remainingStake > 0
  const canTakeHalf = canTakeProfit && remainingStake >= 0.02
  const blimpAltitudePct = Math.min(86, Math.max(8, 8 + (currentRung / 20) * 76))
  const isCrashed = phase === 'settled' && settledSummary?.outcome === 'crash'

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock results={results}>
      <div className="relative flex w-full flex-col gap-2.5 overflow-x-clip text-slate-100">
        {/* TOP STUDIO HEADER STRIP: Nova Host + Altitude & Shield Status */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/25 bg-gradient-to-r from-[#071112] via-[#0a1816] to-[#131209] p-2 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          <Live2DTableHost
            hostId="gameshow"
            mood={hostMood}
            callout={hostCallout}
            compact
            className="min-w-0 flex-1 sm:max-w-[330px]"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/12 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-300 tabular-nums">
              <Compass className="h-3 w-3" />
              RUNG {currentRung}/20
            </span>

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider transition ${
                shieldActive
                  ? 'border-amber-300 bg-amber-400/25 text-amber-200 shadow-[0_0_16px_rgba(245,196,81,0.4)]'
                  : shieldBoosted
                    ? 'border-amber-400/50 bg-amber-500/12 text-amber-300'
                    : 'border-white/12 bg-white/[0.04] text-slate-400'
              }`}
            >
              <Shield className="h-3 w-3" />
              {shieldActive
                ? 'SHIELD ARMED · 50K×'
                : shieldBoosted
                  ? '50K× BOOST ACTIVE'
                  : 'SHIELD UNLOCKED AT GOLD'}
            </span>

            {lockedPayoutGc > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/55 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-200 tabular-nums">
                BANKED {formatCredits(lockedPayoutGc)}
              </span>
            )}
          </div>
        </div>

        {/* MAIN STUDIO STAGE: Blimp Sky Viewport + Glass Blower + 20-Rung Progressive Ladder */}
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-[minmax(0,1fr)_270px]">
          {/* LEFT / CENTER: Sky Blimp Altitude Viewport + Studio Glass Blower + Decision Cockpit */}
          <div className="flex min-w-0 flex-col gap-2.5">
            {/* Animated Obsidian-Emerald-Gold Sky Blimp Viewport */}
            <div className="relative overflow-hidden rounded-2xl border border-amber-400/25 bg-[radial-gradient(ellipse_at_50%_15%,rgba(16,185,129,0.22)_0%,rgba(10,19,20,0.96)_52%,rgba(4,7,11,0.99)_100%)] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] sm:p-4">
              {/* Altitude grid lines & starfield */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-35"
                style={{
                  backgroundImage:
                    'linear-gradient(to bottom, rgba(245,196,81,0.14) 1px, transparent 1px), radial-gradient(circle at 20% 25%, rgba(52,211,153,0.28) 0, transparent 36%), radial-gradient(circle at 82% 20%, rgba(251,191,36,0.22) 0, transparent 34%)',
                  backgroundSize: '100% 42px, 100% 100%, 100% 100%',
                  backgroundPositionY: `${currentRung * 14}px, 0, 0`,
                  transition: 'background-position-y 450ms ease-out',
                }}
              />

              {/* Dramatic Shield Crack Overlay */}
              <AnimatePresence>
                {shieldCrackFlash && (
                  <motion.div
                    initial={{ opacity: 0.9 }}
                    animate={{ opacity: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.85 }}
                    className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-amber-400/20 backdrop-blur-[1px]"
                  >
                    <div className="inline-flex items-center gap-2 rounded-2xl border-2 border-amber-300 bg-slate-950/92 px-4 py-2 text-sm font-black uppercase tracking-wider text-amber-200 shadow-[0_0_32px_rgba(251,191,36,0.75)]">
                      <ShieldAlert className="h-5 w-5 text-amber-300" />
                      SHIELD ABSORBED CRASH!
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="relative z-10 grid grid-cols-1 items-center gap-3 md:grid-cols-[minmax(0,1fr)_225px]">
                {/* Sky Blimp Ascent Canvas */}
                <div className="relative h-[220px] overflow-hidden rounded-xl border border-emerald-400/20 bg-gradient-to-b from-[#040a0e] via-[#071817] to-[#0d1c16] sm:h-[260px]">
                  {/* Altitude readout top-left */}
                  <div className="pointer-events-none absolute left-3 top-2.5 z-10 flex flex-col gap-0.5">
                    <span className="text-[9.5px] font-black uppercase tracking-[0.2em] text-emerald-300/90">
                      {shieldBoosted ? 'GOLD SHIELD PAYTABLE · MAX 50,000×' : 'SKY BLIMP LIVE · MAX 18,000×'}
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span
                        data-testid="sky-blimp-multiplier"
                        className={`text-3xl font-black tracking-tight tabular-nums sm:text-4xl ${
                          isCrashed
                            ? 'text-rose-400'
                            : shieldBoosted
                              ? 'bg-gradient-to-r from-amber-200 via-yellow-300 to-emerald-300 bg-clip-text text-transparent'
                              : 'text-emerald-300'
                        }`}
                      >
                        {currentRung > 0 ? formatLadderMult(currentMult) : '1.0×'}
                      </span>
                      {isInFlight && currentRung < 20 && (
                        <span className="rounded-md border border-amber-400/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                          Next {formatLadderMult(nextRungMult)}
                        </span>
                      )}
                    </div>
                    {isInFlight && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold text-slate-300 tabular-nums">
                        <span>
                          Live Value:{' '}
                          <strong className="text-amber-300">{formatCredits(livePositionGc)}</strong>
                        </span>
                        <span className="text-slate-600">·</span>
                        <span>
                          In Flight:{' '}
                          <strong className="text-white">{formatCredits(remainingStake)}</strong>
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Parallax golden horizon skyline */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 420 70"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-14 w-full opacity-55 transition-transform duration-500"
                    style={{ transform: `translateY(${Math.min(34, currentRung * 1.8)}px)` }}
                  >
                    <path
                      d="M0 70 L0 44 L24 44 L24 30 L48 30 L48 48 L78 48 L78 22 L106 22 L106 42 L144 42 L144 16 L176 16 L176 46 L218 46 L218 26 L252 26 L252 40 L292 40 L292 18 L328 18 L328 45 L370 45 L370 28 L402 28 L402 44 L420 44 L420 70 Z"
                      fill="#071e1b"
                      stroke="#10b981"
                      strokeOpacity="0.35"
                      strokeWidth="1"
                    />
                  </svg>

                  {/* Ascending Golden-Emerald Luxury Blimp */}
                  <motion.div
                    animate={
                      reducedMotion
                        ? { bottom: `${blimpAltitudePct}%` }
                        : isCrashed
                          ? { bottom: '12%', rotate: 24, scale: 0.9, opacity: 0.72 }
                          : {
                              bottom: `${blimpAltitudePct}%`,
                              y: [0, -6, 0],
                              rotate: phase === 'drawing' ? [-2, 2, -2] : [-1, 1, -1],
                              scale: 1,
                              opacity: 1,
                            }
                    }
                    transition={{
                      bottom: { type: 'spring', stiffness: 120, damping: 18 },
                      y: { duration: 2.8, repeat: Infinity, ease: 'easeInOut' },
                      rotate: { duration: 2.2, repeat: Infinity, ease: 'easeInOut' },
                    }}
                    className="pointer-events-none absolute left-1/2 -translate-x-1/2 translate-y-1/2"
                  >
                    <div className="relative flex items-center justify-center">
                      {/* Golden Shield Forcefield Dome */}
                      {shieldActive && (
                        <span
                          aria-hidden="true"
                          className="absolute -inset-4 rounded-full border-2 border-amber-300/80 bg-amber-400/12 shadow-[0_0_28px_rgba(251,191,36,0.65)]"
                        />
                      )}

                      <svg
                        viewBox="0 0 180 94"
                        className="h-24 w-44 drop-shadow-[0_10px_22px_rgba(0,0,0,0.75)] sm:h-28 sm:w-52"
                        aria-label="Sky Blimp aircraft"
                      >
                        <defs>
                          <linearGradient id="blimpHull" x1="0" y1="0" x2="1" y2="1">
                            <stop offset="0%" stopColor={isCrashed ? '#fb7185' : '#34d399'} />
                            <stop offset="48%" stopColor={isCrashed ? '#9f1239' : '#065f46'} />
                            <stop offset="100%" stopColor="#091514" />
                          </linearGradient>
                          <linearGradient id="blimpGold" x1="0" y1="0" x2="1" y2="0">
                            <stop offset="0%" stopColor="#fef08a" />
                            <stop offset="50%" stopColor="#f5c451" />
                            <stop offset="100%" stopColor="#b45309" />
                          </linearGradient>
                        </defs>
                        {/* Tail fins */}
                        <path d="M18 42 L4 24 L34 32 Z" fill="url(#blimpGold)" />
                        <path d="M18 50 L4 68 L34 58 Z" fill="url(#blimpGold)" />
                        {/* Main Zeppelin Hull */}
                        <ellipse
                          cx="96"
                          cy="44"
                          rx="74"
                          ry="28"
                          fill="url(#blimpHull)"
                          stroke="url(#blimpGold)"
                          strokeWidth="2.5"
                        />
                        {/* Gold racing stripe */}
                        <path
                          d="M25 44 Q96 34 168 44 Q96 54 25 44 Z"
                          fill="url(#blimpGold)"
                          opacity="0.92"
                        />
                        {/* Specular hull highlight */}
                        <ellipse cx="98" cy="28" rx="46" ry="7" fill="#ffffff" opacity="0.18" />
                        {/* Gondola cabin */}
                        <rect
                          x="74"
                          y="70"
                          width="42"
                          height="13"
                          rx="5"
                          fill="#0b151a"
                          stroke="#f5c451"
                          strokeWidth="1.8"
                        />
                        <circle cx="84" cy="76.5" r="2.2" fill="#fde047" />
                        <circle cx="95" cy="76.5" r="2.2" fill="#34d399" />
                        <circle cx="106" cy="76.5" r="2.2" fill="#fde047" />
                        {/* Nose beacon */}
                        <circle
                          cx="170"
                          cy="44"
                          r="4"
                          fill={isCrashed ? '#f43f5e' : '#fde047'}
                        />
                      </svg>
                    </div>
                  </motion.div>

                  {/* Out-of-Flow Settled Payout Ribbon (zero layout shift) */}
                  <AnimatePresence>
                    {phase === 'settled' && settledSummary && (
                      <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 6 }}
                        className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center"
                      >
                        <div
                          className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-black shadow-2xl backdrop-blur-md ${
                            settledSummary.totalPayout > 0
                              ? 'border-emerald-400/65 bg-[#062018]/94 text-emerald-200'
                              : 'border-rose-400/60 bg-[#250912]/94 text-rose-200'
                          }`}
                        >
                          <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
                          <span>
                            {settledSummary.outcome === 'summit'
                              ? `SUMMIT REACHED · +${formatCredits(settledSummary.totalPayout)}`
                              : settledSummary.outcome === 'cashout'
                                ? `CASHED OUT · ${formatCredits(settledSummary.totalPayout)} (${formatMultiplier(settledSummary.peakMult)})`
                                : settledSummary.totalPayout > 0
                                  ? `BLIMP CRASHED · BANKED ${formatCredits(settledSummary.totalPayout)}`
                                  : `CRASHED AT RUNG ${settledSummary.peakRung} · BOARD NEXT FLIGHT`}
                          </span>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* 28-Ball Provably-Fair Studio Glass Blower Chamber */}
                <div className="flex flex-col gap-2 rounded-xl border border-amber-400/25 bg-[#070f13]/95 p-2.5 shadow-inner">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
                      Studio Glass Blower
                    </span>
                    <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[9.5px] font-extrabold text-slate-300 tabular-nums">
                      {remainingCounts.total}/28 Balls
                    </span>
                  </div>

                  {/* Circular Glass Dome with Animated Tumbling Balls */}
                  <div className="relative mx-auto flex h-32 w-32 items-center justify-center overflow-hidden rounded-full border-2 border-amber-300/45 bg-[radial-gradient(circle_at_35%_28%,rgba(255,255,255,0.16)_0%,rgba(8,24,26,0.92)_58%,rgba(3,8,12,0.98)_100%)] shadow-[inset_0_0_24px_rgba(16,185,129,0.22),0_0_20px_rgba(245,196,81,0.18)]">
                    {CHAMBER_BALLS.map((ball, idx) => (
                      <motion.span
                        key={idx}
                        aria-hidden="true"
                        animate={
                          reducedMotion
                            ? undefined
                            : {
                                y: phase === 'drawing' ? [-18, 12, -14] : [-4, 4, -4],
                                x: phase === 'drawing' ? [-10, 10, -8] : [-2, 2, -2],
                              }
                        }
                        transition={{
                          duration: phase === 'drawing' ? 0.35 : ball.durationSec,
                          delay: ball.delaySec,
                          repeat: Infinity,
                          ease: 'easeInOut',
                        }}
                        className={`absolute h-4 w-4 rounded-full border border-white/40 shadow-md ${
                          ball.kind === 'green'
                            ? 'bg-gradient-to-br from-emerald-300 to-emerald-600'
                            : ball.kind === 'gold'
                              ? 'bg-gradient-to-br from-amber-200 to-amber-500'
                              : 'bg-gradient-to-br from-rose-400 to-rose-700'
                        }`}
                        style={{ left: `${ball.leftPct}%`, top: `${ball.topPct}%` }}
                      />
                    ))}

                    {/* Featured Drawn Ball Pop-Out */}
                    <AnimatePresence mode="wait">
                      {lastBall ? (
                        <motion.div
                          key={lastBall.id}
                          initial={{ scale: 0.4, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={{ scale: 0.7, opacity: 0 }}
                          transition={{ type: 'spring', stiffness: 420, damping: 24 }}
                          className={`relative z-10 grid h-14 w-14 place-items-center rounded-full border-2 text-center shadow-[0_0_24px_rgba(0,0,0,0.7)] ${
                            lastBall.kind === 'green'
                              ? 'border-emerald-200 bg-gradient-to-br from-emerald-300 via-emerald-500 to-emerald-800 text-slate-950'
                              : lastBall.kind === 'gold'
                                ? 'border-amber-100 bg-gradient-to-br from-yellow-200 via-amber-400 to-amber-700 text-slate-950'
                                : 'border-rose-200 bg-gradient-to-br from-rose-400 via-rose-600 to-rose-900 text-white'
                          }`}
                        >
                          <span className="text-[11px] font-black uppercase leading-none">
                            {lastBall.kind === 'green'
                              ? 'CLIMB'
                              : lastBall.kind === 'gold'
                                ? 'SHIELD'
                                : 'CRASH'}
                          </span>
                        </motion.div>
                      ) : (
                        <span className="relative z-10 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[9.5px] font-black uppercase tracking-wider text-slate-200">
                          READY
                        </span>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Remaining Odds Pills (Green % | Shield | Red %) */}
                  <div className="grid grid-cols-3 gap-1 text-center tabular-nums">
                    <div className="rounded-lg border border-emerald-400/35 bg-emerald-500/12 px-1 py-1">
                      <span className="block text-[8.5px] font-black uppercase text-emerald-300">
                        Green ({remainingCounts.green})
                      </span>
                      <strong className="text-[11px] font-black text-white">
                        {greenPct.toFixed(1)}%
                      </strong>
                    </div>
                    <div className="rounded-lg border border-amber-400/40 bg-amber-500/12 px-1 py-1">
                      <span className="block text-[8.5px] font-black uppercase text-amber-300">
                        Shield ({remainingCounts.gold})
                      </span>
                      <strong className="text-[11px] font-black text-amber-200">
                        {goldPct.toFixed(1)}%
                      </strong>
                    </div>
                    <div className="rounded-lg border border-rose-400/35 bg-rose-500/12 px-1 py-1">
                      <span className="block text-[8.5px] font-black uppercase text-rose-300">
                        Red ({remainingCounts.red})
                      </span>
                      <strong className="text-[11px] font-black text-white">
                        {redPct.toFixed(1)}%
                      </strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* Recent Ball Trail Strip */}
              <div className="relative z-10 mt-2.5 flex items-center gap-2 rounded-xl border border-white/10 bg-black/45 px-2.5 py-1.5">
                <span className="shrink-0 text-[9.5px] font-black uppercase tracking-wider text-slate-400">
                  Ball Trail
                </span>
                <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {drawnBalls.length === 0 ? (
                    <span className="text-[11px] text-slate-500">
                      19 Green · 1 Gold Shield · 8 Red balls loaded in blower
                    </span>
                  ) : (
                    drawnBalls.map((item) => (
                      <span
                        key={item.id}
                        title={item.note}
                        className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[10px] font-black tabular-nums ${
                          item.kind === 'green'
                            ? 'border-emerald-400/55 bg-emerald-500/20 text-emerald-200'
                            : item.kind === 'gold'
                              ? 'border-amber-300/75 bg-amber-400/25 text-amber-200'
                              : 'border-rose-400/55 bg-rose-500/20 text-rose-200'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            item.kind === 'green'
                              ? 'bg-emerald-400'
                              : item.kind === 'gold'
                                ? 'bg-amber-300'
                                : 'bg-rose-400'
                          }`}
                        />
                        {item.kind === 'green'
                          ? `R${item.rungAfter}`
                          : item.kind === 'gold'
                            ? 'SHIELD'
                            : 'RED'}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* DESKTOP DECISION COCKPIT & BOARDING CONTROLS (md+) */}
            <div className="relative hidden rounded-2xl border border-emerald-400/25 bg-[#081214]/95 p-3 shadow-xl md:block">
              {!isInFlight ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Boarding Stake
                    </span>
                    <div className="flex items-center gap-1">
                      {QUICK_CHIPS.map((chip) => {
                        const active = stake === chip.amount
                        return (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() => {
                              playSound('chip')
                              triggerHaptic('tap')
                              setStake(chip.amount)
                            }}
                            className={`h-9 rounded-lg border px-3 text-xs font-black tabular-nums transition active:scale-95 ${
                              active
                                ? 'border-amber-300 bg-amber-400/20 text-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.28)]'
                                : 'border-white/12 bg-white/[0.04] text-slate-200 hover:border-emerald-400/45'
                            }`}
                          >
                            {chip.label} GC
                          </button>
                        )
                      })}
                    </div>
                    <div className="flex items-center rounded-lg border border-white/12 bg-black/50 px-2.5 py-1.5">
                      <input
                        type="number"
                        min={1}
                        max={Math.max(10000, balance)}
                        step={1}
                        value={stake}
                        onChange={(e) => setStake(Math.max(1, Number(e.target.value) || 1))}
                        aria-label="Sky Blimp boarding stake in GC"
                        className="w-20 bg-transparent text-xs font-black text-white tabular-nums outline-none"
                      />
                      <span className="text-[10px] font-bold text-amber-300">GC</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    data-testid="sky-blimp-board-btn"
                    onClick={handleBoardBlimp}
                    className="inline-flex h-11 items-center gap-2 rounded-xl border border-emerald-200/70 bg-gradient-to-r from-emerald-400 via-[#00e701] to-amber-300 px-6 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(0,231,1,0.38)] transition hover:brightness-110 active:scale-[0.98]"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Board Blimp ({formatCredits(stake)})
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    data-testid="sky-blimp-take-half-btn"
                    disabled={!canTakeHalf}
                    onClick={handleTakeHalf}
                    className="flex h-12 flex-col items-center justify-center rounded-xl border border-amber-300/65 bg-amber-500/18 px-3 text-amber-100 transition hover:bg-amber-500/28 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span className="text-xs font-black uppercase tracking-wider">Take Half</span>
                    <span className="text-[10.5px] font-bold text-amber-300 tabular-nums">
                      {canTakeHalf ? `+${formatCredits(halfCashoutGc)} & Fly` : 'Climb 1+ Rung'}
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="sky-blimp-continue-btn"
                    disabled={phase !== 'decision'}
                    onClick={handleContinue}
                    className="flex h-12 flex-col items-center justify-center rounded-xl border border-emerald-200/80 bg-gradient-to-r from-emerald-400 to-[#00e701] px-3 text-slate-950 shadow-[0_0_22px_rgba(0,231,1,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span className="inline-flex items-center gap-1 text-xs font-black uppercase tracking-wider">
                      <ArrowUpRight className="h-4 w-4" />
                      Continue
                    </span>
                    <span className="text-[10.5px] font-extrabold text-slate-900 tabular-nums">
                      {phase === 'drawing' ? 'Drawing Ball…' : `Next ${formatLadderMult(nextRungMult)}`}
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="sky-blimp-take-all-btn"
                    disabled={!canTakeProfit}
                    onClick={handleTakeAll}
                    className="flex h-12 flex-col items-center justify-center rounded-xl border border-sky-300/65 bg-sky-500/20 px-3 text-sky-100 transition hover:bg-sky-500/30 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span className="text-xs font-black uppercase tracking-wider">Take All</span>
                    <span className="text-[10.5px] font-bold text-sky-200 tabular-nums">
                      {canTakeProfit ? formatCredits(livePositionGc) : 'Climb 1+ Rung'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT PANEL: 20-Rung Progressive Multiplier Ladder */}
          <aside className="flex flex-col rounded-2xl border border-amber-400/25 bg-[#071012]/95 p-2.5 shadow-xl">
            <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
              <div className="flex items-center gap-1.5">
                <TrendingUp className="h-3.5 w-3.5 text-amber-300" />
                <span className="text-[11px] font-black uppercase tracking-[0.14em] text-white">
                  20-Rung Ladder
                </span>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                  shieldBoosted
                    ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-300/60'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {shieldBoosted ? '50,000× SHIELD' : '18,000× BASE'}
              </span>
            </div>

            <div className="grid max-h-[340px] grid-cols-2 gap-1 overflow-y-auto pr-0.5 lg:max-h-[410px] lg:grid-cols-1">
              {Array.from({ length: 20 }, (_, idx) => {
                const rung = 20 - idx
                const mult = activeLadder[rung - 1]
                const isCurrent = currentRung === rung
                const isNext = currentRung + 1 === rung && isInFlight
                const isPassed = currentRung > rung
                const isTopTier = rung >= 16

                return (
                  <div
                    key={rung}
                    data-ladder-rung={rung}
                    data-ladder-active={isCurrent ? 'true' : undefined}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1 text-[11px] tabular-nums transition ${
                      isCurrent
                        ? 'border-amber-300 bg-gradient-to-r from-emerald-500/35 to-amber-400/30 font-black text-white shadow-[0_0_16px_rgba(245,196,81,0.35)]'
                        : isNext
                          ? 'border-emerald-400/60 bg-emerald-500/14 font-extrabold text-emerald-200'
                          : isPassed
                            ? 'border-emerald-500/25 bg-emerald-500/8 font-bold text-emerald-400/75'
                            : isTopTier
                              ? 'border-amber-400/25 bg-amber-500/[0.06] font-bold text-amber-200/90'
                              : 'border-white/8 bg-white/[0.02] font-semibold text-slate-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`inline-grid h-4 w-5 place-items-center rounded text-[9px] font-black ${
                          isCurrent
                            ? 'bg-amber-300 text-slate-950'
                            : isPassed
                              ? 'bg-emerald-500/30 text-emerald-200'
                              : 'bg-white/8 text-slate-400'
                        }`}
                      >
                        {rung}
                      </span>
                      {rung === 20 && <Flame className="h-3 w-3 text-amber-300" />}
                      {isNext && <Zap className="h-3 w-3 text-emerald-300" />}
                    </span>
                    <span className={isCurrent ? 'text-amber-200' : ''}>
                      {formatLadderMult(mult)}
                    </span>
                  </div>
                )
              })}
            </div>
          </aside>
        </div>

        {/* STICKY < md MOBILE 1-THUMB DOCK */}
        <div
          data-mobile-show-dock="true"
          className="sticky bottom-0 z-30 mt-1 flex flex-col gap-1.5 rounded-t-2xl border-t border-emerald-400/30 bg-[#071113]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.72)] backdrop-blur-md md:hidden"
        >
          {!isInFlight ? (
            <>
              <div className="grid grid-cols-5 gap-1" role="group" aria-label="Quick chip pills">
                {QUICK_CHIPS.map((chip) => {
                  const active = stake === chip.amount
                  return (
                    <button
                      key={`m-${chip.label}`}
                      type="button"
                      onClick={() => {
                        playSound('chip')
                        triggerHaptic('tap')
                        setStake(chip.amount)
                      }}
                      className={`h-8 rounded-lg border text-[11px] font-black tabular-nums transition active:scale-95 ${
                        active
                          ? 'border-amber-300 bg-amber-400/20 text-amber-200'
                          : 'border-white/12 bg-black/45 text-slate-200'
                      }`}
                    >
                      {chip.label}
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                onClick={handleBoardBlimp}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-emerald-200/75 bg-gradient-to-r from-emerald-400 via-[#00e701] to-amber-300 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_20px_rgba(0,231,1,0.35)] active:scale-[0.98]"
              >
                <Play className="h-4 w-4 fill-current" />
                Board Blimp · {formatCredits(stake)}
              </button>
            </>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={!canTakeHalf}
                onClick={handleTakeHalf}
                className="flex h-11 flex-col items-center justify-center rounded-xl border border-amber-300/65 bg-amber-500/20 px-1.5 text-amber-100 active:scale-95 disabled:opacity-40"
              >
                <span className="text-[10.5px] font-black uppercase leading-none">Take Half</span>
                <span className="mt-0.5 truncate text-[9.5px] font-bold text-amber-200 tabular-nums">
                  {canTakeHalf ? formatCredits(halfCashoutGc) : '—'}
                </span>
              </button>

              <button
                type="button"
                disabled={phase !== 'decision'}
                onClick={handleContinue}
                className="flex h-11 flex-col items-center justify-center rounded-xl border border-emerald-200/80 bg-gradient-to-r from-emerald-400 to-[#00e701] px-1.5 text-slate-950 active:scale-95 disabled:opacity-45"
              >
                <span className="text-[11px] font-black uppercase leading-none">Continue</span>
                <span className="mt-0.5 text-[9.5px] font-extrabold text-slate-900 tabular-nums">
                  {phase === 'drawing' ? 'Drawing…' : formatLadderMult(nextRungMult)}
                </span>
              </button>

              <button
                type="button"
                disabled={!canTakeProfit}
                onClick={handleTakeAll}
                className="flex h-11 flex-col items-center justify-center rounded-xl border border-sky-300/65 bg-sky-500/20 px-1.5 text-sky-100 active:scale-95 disabled:opacity-40"
              >
                <span className="text-[10.5px] font-black uppercase leading-none">Take All</span>
                <span className="mt-0.5 truncate text-[9.5px] font-bold text-sky-200 tabular-nums">
                  {canTakeProfit ? formatCredits(livePositionGc) : '—'}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      <AnimeCutInOverlay
        payload={cutInPayload}
        onComplete={() => setCutInPayload(null)}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="sky-blimp"
        gameTitle="Sky Blimp Live"
        mascotUrl={`/assets/games/hosts/host-gameshow-win.webp${ASSET_CACHE_BUST}`}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default SkyBlimpLiveGame
