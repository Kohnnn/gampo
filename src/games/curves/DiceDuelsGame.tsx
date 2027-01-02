import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Bot, Crown, Flame, RotateCcw, Shield, Swords, Trophy, User } from 'lucide-react'
import type { BetResult, FairnessReceipt } from '../../core/types'
import { nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-diceduels') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

type ArenaFormat = 2 | 3 | 4

interface DuelSeat {
  id: string
  name: string
  tag: string
  isPlayer: boolean
  accent: string
  roll: number | null
  displayRoll: number
  isTiedLeader: boolean
  isWinner: boolean
  eliminatedInTiebreak: boolean
}

interface DuelHistoryRow {
  id: string
  format: ArenaFormat
  stake: number
  pot: number
  playerWon: boolean
  winnerName: string
  playerRoll: number
  winningRoll: number
  tieRounds: number
  createdAt: number
}

const BOT_PROFILES = [
  { id: 'bot-kestrel', name: 'KestrelBot', tag: 'CYBER-01', accent: '#38bdf8' },
  { id: 'bot-mirage', name: 'MirageBot', tag: 'CYBER-02', accent: '#f5a623' },
  { id: 'bot-viper', name: 'ViperBot', tag: 'CYBER-03', accent: '#de4c41' },
] as const

const FORMAT_OPTIONS: ReadonlyArray<{ seats: ArenaFormat; label: string; short: string }> = [
  { seats: 2, label: '1v1 Duel', short: '1v1' },
  { seats: 3, label: '3-Way Arena', short: '3-Way' },
  { seats: 4, label: '4-Way Arena', short: '4-Way' },
]

const PIP_MAP: Record<number, ReadonlyArray<[number, number]>> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
}

function buildSeats(format: ArenaFormat): DuelSeat[] {
  const seats: DuelSeat[] = [
    {
      id: 'player',
      name: 'You',
      tag: 'OPERATOR',
      isPlayer: true,
      accent: '#00e701',
      roll: null,
      displayRoll: 0,
      isTiedLeader: false,
      isWinner: false,
      eliminatedInTiebreak: false,
    },
  ]
  for (let i = 0; i < format - 1; i += 1) {
    const bot = BOT_PROFILES[i]
    seats.push({
      id: bot.id,
      name: bot.name,
      tag: bot.tag,
      isPlayer: false,
      accent: bot.accent,
      roll: null,
      displayRoll: 0,
      isTiedLeader: false,
      isWinner: false,
      eliminatedInTiebreak: false,
    })
  }
  return seats
}

function diceFacesFromScore(score: number): [number, number] {
  const scaled = Math.max(0, Math.round(score * 100))
  const d1 = (Math.floor(scaled / 17) % 6) + 1
  const d2 = (scaled % 6) + 1
  return [d1, d2]
}

function NeonDieSvg({
  value,
  accent,
  active,
}: {
  value: number
  accent: string
  active: boolean
}) {
  const pips = PIP_MAP[value] ?? PIP_MAP[1]
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      className="h-11 w-11 shrink-0 transition-transform duration-150"
      style={{
        filter: active ? `drop-shadow(0 0 10px ${accent}99)` : 'none',
      }}
    >
      <rect
        x="7"
        y="7"
        width="86"
        height="86"
        rx="18"
        fill="#0d1117"
        stroke={active ? accent : '#344254'}
        strokeWidth="5"
      />
      <rect
        x="14"
        y="14"
        width="72"
        height="72"
        rx="13"
        fill="#151b23"
        stroke={accent}
        strokeOpacity={active ? '0.45' : '0.16'}
        strokeWidth="2"
      />
      {pips.map(([cx, cy], idx) => (
        <circle
          key={idx}
          cx={cx}
          cy={cy}
          r="8.5"
          fill={active ? accent : '#94a3b8'}
        />
      ))}
    </svg>
  )
}

function rollHundred(receipt: FairnessReceipt): number {
  return round2(Math.min(100, Math.floor(receipt.roll * 10001) / 100))
}

export function DiceDuelsGame() {
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const effectiveRtp = oddsBoostedRtp(0.98, oddsMode)

  const [format, setFormat] = useState<ArenaFormat>(2)
  const [seats, setSeats] = useState<DuelSeat[]>(() => buildSeats(2))
  const [rolling, setRolling] = useState(false)
  const [suddenDeathRound, setSuddenDeathRound] = useState(0)
  const [activeStake, setActiveStake] = useState(10)
  const [winStreak, setWinStreak] = useState(0)
  const [duelSeq, setDuelSeq] = useState(0)
  const [lastOutcome, setLastOutcome] = useState<DuelHistoryRow | null>(null)
  const [feed, setFeed] = useState<DuelHistoryRow[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const rafRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const rollingRef = useRef(false)
  const lastStakeRef = useRef(10)

  const potMultiplier = useMemo(() => round2(format * effectiveRtp), [effectiveRtp, format])

  const cleanupTimers = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  useEffect(() => () => cleanupTimers(), [cleanupTimers])

  const handleFormatChange = (next: ArenaFormat) => {
    if (rollingRef.current) return
    playSound('click')
    triggerHaptic('tap')
    setFormat(next)
    setSeats(buildSeats(next))
    setSuddenDeathRound(0)
    setLastOutcome(null)
  }

  const runDuelWave = useCallback(
    (
      stake: number,
      arenaFormat: ArenaFormat,
      activeSeatIds: Set<string>,
      baseSeats: DuelSeat[],
      tieRound: number,
      initialPlayerReceipt: FairnessReceipt | null,
    ) => {
      const waveRolls = new Map<string, number>()
      let primaryReceipt = initialPlayerReceipt

      for (const seat of baseSeats) {
        if (!activeSeatIds.has(seat.id)) continue
        const scope = tieRound > 0 ? `diceduels:tiebreak:${tieRound}:${seat.id}` : `diceduels:${seat.id}`
        const receipt = nextRoll(scope)
        if (seat.isPlayer && !primaryReceipt) primaryReceipt = receipt
        waveRolls.set(seat.id, rollHundred(receipt))
      }

      const durationMs = turboMode ? 480 : 1450
      const startTs = performance.now()
      playSound('diceRoll')

      const tick = (now: number) => {
        const elapsed = now - startTs
        const progress = Math.min(1, elapsed / durationMs)

        if (progress < 1) {
          setSeats((prev) =>
            prev.map((seat, idx) => {
              if (!activeSeatIds.has(seat.id)) return seat
              const target = waveRolls.get(seat.id) ?? 50
              // Deterministic visual scramble during animation using elapsed frame hash
              const phase = Math.floor(elapsed / 42)
              const synthetic = ((phase * 37 + (idx + 1) * 29 + Math.round(target * 13)) % 9999) / 100
              const blended = progress > 0.82 ? target : synthetic
              return {
                ...seat,
                displayRoll: round2(blended),
                isWinner: false,
                isTiedLeader: false,
              }
            }),
          )
          rafRef.current = window.requestAnimationFrame(tick)
          return
        }

        rafRef.current = null
        playSound('diceLand')

        // Compute top score among competing seats
        let maxRoll = -1
        for (const id of activeSeatIds) {
          const val = waveRolls.get(id) ?? 0
          if (val > maxRoll) maxRoll = val
        }
        const topIds = Array.from(activeSeatIds).filter((id) => (waveRolls.get(id) ?? 0) === maxRoll)

        if (topIds.length > 1) {
          // Sudden-Death Tie-Breaker!
          const nextTieRound = tieRound + 1
          setSuddenDeathRound(nextTieRound)
          triggerHaptic('scatter')
          const tiedSet = new Set(topIds)
          const updatedSeats = baseSeats.map((seat) => {
            if (!activeSeatIds.has(seat.id)) return { ...seat, eliminatedInTiebreak: true }
            const rolled = waveRolls.get(seat.id) ?? seat.roll ?? 0
            return {
              ...seat,
              roll: rolled,
              displayRoll: rolled,
              isTiedLeader: tiedSet.has(seat.id),
              isWinner: false,
              eliminatedInTiebreak: !tiedSet.has(seat.id),
            }
          })
          setSeats(updatedSeats)
          timerRef.current = window.setTimeout(() => {
            runDuelWave(stake, arenaFormat, tiedSet, updatedSeats, nextTieRound, primaryReceipt)
          }, turboMode ? 240 : 850)
          return
        }

        // Sole Winner Determined!
        const winnerId = topIds[0]
        const finalSeats = baseSeats.map((seat) => {
          const rolled = activeSeatIds.has(seat.id)
            ? (waveRolls.get(seat.id) ?? 0)
            : (seat.roll ?? 0)
          return {
            ...seat,
            roll: rolled,
            displayRoll: rolled,
            isTiedLeader: false,
            isWinner: seat.id === winnerId,
          }
        })
        setSeats(finalSeats)

        const winnerSeat = finalSeats.find((s) => s.id === winnerId) ?? finalSeats[0]
        const playerSeat = finalSeats.find((s) => s.isPlayer) ?? finalSeats[0]
        const playerWon = winnerSeat.isPlayer
        const pot = round2(stake * arenaFormat * effectiveRtp)
        const payout = playerWon ? pot : 0
        const net = round2(payout - stake)
        const mult = playerWon ? round2(pot / Math.max(0.01, stake)) : 0

        if (playerWon) {
          creditReturn(payout, 'diceduels', {
            format: arenaFormat,
            playerRoll: playerSeat.roll ?? 0,
            winningRoll: winnerSeat.roll ?? 0,
            tieRounds: tieRound,
          })
        }

        const row: DuelHistoryRow = {
          id: `duel-${Date.now()}-${primaryReceipt?.nonce ?? 0}`,
          format: arenaFormat,
          stake,
          pot,
          playerWon,
          winnerName: winnerSeat.name,
          playerRoll: playerSeat.roll ?? 0,
          winningRoll: winnerSeat.roll ?? 0,
          tieRounds: tieRound,
          createdAt: Date.now(),
        }
        setLastOutcome(row)
        setDuelSeq((s) => s + 1)
        setWinStreak((prev) => (playerWon ? prev + 1 : 0))
        setFeed((prev) => [row, ...prev].slice(0, 14))

        const result: BetResult = {
          id: row.id,
          game: 'diceduels',
          stake,
          payout,
          net,
          multiplier: mult,
          won: playerWon,
          nonce: primaryReceipt?.nonce,
          roll: primaryReceipt?.roll,
          fairness: primaryReceipt ?? undefined,
          createdAt: row.createdAt,
          meta: {
            format: arenaFormat,
            winner: winnerSeat.name,
            playerRoll: playerSeat.roll,
            tieRounds: tieRound,
          },
        }
        setResults((prev) => [result, ...prev].slice(0, 14))

        if (playerWon && mult >= getBigWinThreshold('diceduels')) {
          setBigWin({ amount: payout, multiplier: mult })
          playSound('bigwin')
          triggerHaptic('bigWin')
        } else if (playerWon) {
          playSound('win')
          triggerHaptic('win')
        } else {
          playSound('lose')
          triggerHaptic('mineBoom')
        }

        rollingRef.current = false
        setRolling(false)
      }

      rafRef.current = window.requestAnimationFrame(tick)
    },
    [creditReturn, effectiveRtp, turboMode],
  )

  const startDuel = useCallback(
    (stake: number) => {
      if (rollingRef.current) return
      const safeStake = round2(Math.max(1, stake))
      if (!placeStake(safeStake, 'diceduels')) {
        playSound('lose')
        return
      }
      lastStakeRef.current = safeStake
      setActiveStake(safeStake)
      setBigWin(null)
      setSuddenDeathRound(0)
      setLastOutcome(null)

      const freshSeats = buildSeats(format)
      setSeats(freshSeats)
      rollingRef.current = true
      setRolling(true)
      triggerHaptic('spinKick')

      const allIds = new Set(freshSeats.map((s) => s.id))
      runDuelWave(safeStake, format, allIds, freshSeats, 0, null)
    },
    [format, placeStake, runDuelWave],
  )

  const displayedPot = round2(activeStake * format * effectiveRtp)

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    startDuel(readDockStake(lastStakeRef.current))
  }, Boolean(bigWin) || !rolling)

  return (
    <GameWorkspace
      game="diceduels"
      onPlay={startDuel}
      activeRound={rolling}
      supportsAuto={false}
      expectedMultiplier={potMultiplier}
      results={results}
      stake={activeStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setActiveStake(val)
      }}
      betDockChildren={
        <div className="space-y-3">
          {/* Arena Format Selector */}
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">
              Arena Format
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {FORMAT_OPTIONS.map((opt) => (
                <button
                  key={opt.seats}
                  type="button"
                  disabled={rolling}
                  onClick={() => handleFormatChange(opt.seats)}
                  className={`rounded-lg border py-2 text-xs font-extrabold transition ${
                    format === opt.seats
                      ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-45`}
                >
                  {opt.short}
                </button>
              ))}
            </div>
          </div>

          {/* Arena Payout Breakdown */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Seats</span>
              <strong className="font-extrabold text-[var(--text-primary)] tabular-nums">
                {format} Players
              </strong>
            </div>
            <div className="mt-1.5 flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Winner Multiplier</span>
              <strong className="font-black text-[#00e701] tabular-nums">
                {formatMultiplier(potMultiplier)}
              </strong>
            </div>
            <div className="mt-1.5 flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Win Odds</span>
              <strong className="font-bold text-[#f5a623] tabular-nums">
                {(100 / format).toFixed(1)}%
              </strong>
            </div>
          </div>
        </div>
      }
    >
      {/* Neon Cyber-Dice Arena Cabinet */}
      <div className="relative mx-auto flex w-full max-w-4xl flex-col gap-4 overflow-x-clip rounded-3xl border-2 border-emerald-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(0,231,1,0.16)_0%,rgba(9,17,26,0.97)_48%,rgba(5,9,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(74,222,128,0.22)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00e701] via-sky-400 to-amber-400"
        />

        {/* Top Arena Header Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/40 px-3.5 py-3">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#00e701]/40 bg-[#00e701]/12 text-[#00e701]">
              <Swords className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-black tracking-tight text-white">
                  {FORMAT_OPTIONS.find((f) => f.seats === format)?.label}
                </h2>
                <span className="rounded bg-[#00e701]/15 px-1.5 py-0.5 text-[10px] font-black text-[#00e701]">
                  98% POT SWEEP
                </span>
                {winStreak > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/75 bg-amber-400/20 px-2 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                    <Flame className="h-3 w-3 text-amber-300" />
                    {winStreak}×
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Highest 0.00–100.00 roll takes the arena pot · Sudden-death tie-breakers enabled
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-1.5 text-right">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Arena Pot
              </span>
              <strong className="text-sm font-black text-[#00e701] tabular-nums">
                {formatCredits(displayedPot)}
              </strong>
            </div>
            {lastOutcome && !rolling && (
              <button
                type="button"
                onClick={() => startDuel(lastStakeRef.current)}
                className="stake-cta-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-black"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Re-Duel
              </button>
            )}
          </div>
        </div>

        {/* Recent Duels Ribbon */}
        {results.length > 0 && (
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 8).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[#00e701] text-[#041d08]'
                    : 'border border-white/15 bg-black/40 text-slate-400'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        )}

        {/* Sudden-Death Tie-Breaker Banner */}
        {suddenDeathRound > 0 && (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-[#f5a623]/70 bg-gradient-to-r from-[#de4c41]/25 via-[#f5a623]/20 to-[#de4c41]/25 px-4 py-2 text-xs font-black uppercase tracking-widest text-[#fde047]">
            <Flame className="h-4 w-4 text-[#de4c41]" />
            Sudden-Death Tie-Breaker · Round #{suddenDeathRound}
          </div>
        )}

        {/* Synchronized Animated Cyber Duel Cards */}
        <motion.div
          key={`duel-grid-pulse-${duelSeq}`}
          animate={
            duelSeq > 0 && !rolling && !reducedMotion
              ? lastOutcome?.playerWon
                ? { scale: [1, 1.015, 1] }
                : { x: [0, -4, 4, -2, 0] }
              : { scale: 1, x: 0 }
          }
          transition={{ duration: 0.34 }}
          className={`grid gap-3.5 ${
            format === 2
              ? 'grid-cols-1 sm:grid-cols-2'
              : format === 3
                ? 'grid-cols-1 sm:grid-cols-3'
                : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'
          }`}
        >
          {seats.map((seat) => {
            const [dieA, dieB] = diceFacesFromScore(seat.displayRoll)
            const isHighlighted = seat.isWinner || seat.isTiedLeader
            return (
              <div
                key={seat.id}
                className={`relative flex flex-col justify-between overflow-hidden rounded-2xl border p-4 transition-all duration-200 ${
                  seat.isWinner
                    ? 'border-[#00e701] bg-[radial-gradient(circle_at_50%_0%,rgba(0,231,1,0.22),rgba(13,17,23,0.98)_70%)] shadow-[0_0_30px_rgba(0,231,1,0.26)]'
                    : seat.isTiedLeader
                      ? 'border-[#f5a623] bg-[radial-gradient(circle_at_50%_0%,rgba(245,166,35,0.2),rgba(13,17,23,0.98)_70%)] shadow-[0_0_24px_rgba(245,166,35,0.24)]'
                      : seat.eliminatedInTiebreak
                        ? 'border-[var(--border)] bg-[#0d1117]/75 opacity-55'
                        : 'border-[var(--border)] bg-[var(--bg-panel)]'
                }`}
              >
                {/* Winner / Leader Crown */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border text-white"
                      style={{
                        borderColor: `${seat.accent}66`,
                        backgroundColor: `${seat.accent}20`,
                        color: seat.accent,
                      }}
                    >
                      {seat.isPlayer ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-white">{seat.name}</p>
                      <span className="text-[10px] font-bold tracking-wider text-[var(--text-muted)]">
                        {seat.tag}
                      </span>
                    </div>
                  </div>

                  {seat.isWinner ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#00e701] px-2 py-0.5 text-[10px] font-black text-[#041d08] shadow-[0_0_12px_rgba(0,231,1,0.65)]">
                      <Crown className="h-3 w-3" />
                      WIN
                    </span>
                  ) : seat.isTiedLeader ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#f5a623] px-2 py-0.5 text-[10px] font-black text-[#1a1102]">
                      <Flame className="h-3 w-3" />
                      TIE
                    </span>
                  ) : (
                    <Shield className="h-4 w-4 text-[var(--text-muted)]/50" />
                  )}
                </div>

                {/* Twin Neon Dice Faces */}
                <div className="my-5 flex items-center justify-center gap-3">
                  <NeonDieSvg
                    value={dieA}
                    accent={seat.isWinner ? '#00e701' : seat.accent}
                    active={rolling || isHighlighted}
                  />
                  <NeonDieSvg
                    value={dieB}
                    accent={seat.isWinner ? '#00e701' : seat.accent}
                    active={rolling || isHighlighted}
                  />
                </div>

                {/* Live Rolling Digital 0.00–100.00 Counter */}
                <div className="rounded-xl border border-white/10 bg-[#0a0e13] px-3 py-2.5 text-center">
                  <span className="block text-[9px] font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                    Duel Score
                  </span>
                  <p
                    className={`mt-0.5 font-mono text-3xl font-black tracking-tight tabular-nums ${
                      seat.isWinner
                        ? 'text-[#00e701]'
                        : seat.isTiedLeader
                          ? 'text-[#f5a623]'
                          : 'text-white'
                    }`}
                  >
                    {seat.roll === null && !rolling ? '--.--' : seat.displayRoll.toFixed(2)}
                  </p>
                </div>
              </div>
            )
          })}
        </motion.div>

        {/* Duel Outcome Strip (permanently reserved slot so rolling/settling causes 0px shift) */}
        <div
          aria-live="polite"
          className={`flex min-h-[48px] flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold transition-colors ${
            lastOutcome && !rolling
              ? lastOutcome.playerWon
                ? 'border-[#00e701]/60 bg-[#00e701]/12 text-[#00e701]'
                : 'border-[#de4c41]/55 bg-[#de4c41]/12 text-[#ff766b]'
              : 'border-[var(--border)] bg-[var(--bg-panel)]/70 text-[var(--text-muted)]'
          }`}
        >
          {lastOutcome && !rolling ? (
            <>
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 shrink-0" />
                <span>
                  {lastOutcome.playerWon
                    ? `Victory! Your ${lastOutcome.playerRoll.toFixed(2)} swept the ${formatCredits(lastOutcome.pot)} arena pot.`
                    : `${lastOutcome.winnerName} claimed the pot with ${lastOutcome.winningRoll.toFixed(2)} (your roll: ${lastOutcome.playerRoll.toFixed(2)}).`}
                </span>
              </div>
              {lastOutcome.tieRounds > 0 && (
                <span className="rounded-full bg-[#f5a623]/20 px-2.5 py-0.5 text-[10px] font-black text-[#f5a623]">
                  {lastOutcome.tieRounds} Sudden-Death Tie-Break{lastOutcome.tieRounds > 1 ? 's' : ''}
                </span>
              )}
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 shrink-0 opacity-50" />
              <span>
                {rolling ? 'Rolling arena dice…' : 'Launch a duel to see the winner readout'}
              </span>
            </div>
          )}
        </div>

        {/* Recent Arena Round Feed */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
              Arena Round Feed
            </span>
            <span className="text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
              {feed.length} duel{feed.length === 1 ? '' : 's'}
            </span>
          </div>

          {feed.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 py-5 text-center text-xs text-[var(--text-muted)]">
              Launch a 1v1, 3-Way, or 4-Way cyber dice duel to populate the feed.
            </p>
          ) : (
            <div className="space-y-1.5">
              {feed.slice(0, 6).map((row) => (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)]/60 bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--text-secondary)]">
                      {row.format === 2 ? '1v1' : `${row.format}-Way`}
                    </span>
                    <span className="font-bold text-white">
                      Winner: <strong className={row.playerWon ? 'text-[#00e701]' : 'text-[#f5a623]'}>{row.winnerName}</strong>
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      ({row.winningRoll.toFixed(2)} vs you {row.playerRoll.toFixed(2)})
                    </span>
                    {row.tieRounds > 0 && (
                      <span className="rounded bg-[#f5a623]/20 px-1.5 py-0.5 text-[9px] font-black text-[#f5a623]">
                        SD×{row.tieRounds}
                      </span>
                    )}
                  </div>
                  <span
                    className={`font-black tabular-nums ${
                      row.playerWon ? 'text-[#00e701]' : 'text-[#de4c41]'
                    }`}
                  >
                    {row.playerWon ? `+${formatCredits(row.pot)}` : `-${formatCredits(row.stake)}`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): 1v1 | 3-Way | 4-Way + Launch Duel CTA */}
      <div
        data-mobile-thumb-bar="diceduels-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1.5">
          {FORMAT_OPTIONS.map((opt) => (
            <button
              key={opt.seats}
              type="button"
              disabled={rolling}
              onClick={() => handleFormatChange(opt.seats)}
              className={`min-h-[34px] rounded-xl border px-2 py-1 text-[11px] font-black transition active:scale-[0.97] disabled:opacity-45 ${
                format === opt.seats
                  ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {opt.short}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={rolling}
          onClick={() => startDuel(activeStake)}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Swords className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {rolling ? 'Rolling Arena…' : `Duel (${formatMultiplier(potMultiplier)}) · ${formatCredits(activeStake)}`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="diceduels"
        gameTitle="Dice Duels"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default DiceDuelsGame
