import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Eye, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { formatCredits, round2 } from '../../core/format'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'
import { PlayingCard } from '../../engines/table/CardDeckView'
import { ChipStack, chipDenominationForAmount } from '../../engines/table/ChipStack'

export type BaccaratSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export interface BaccaratCard {
  rank: string
  suit: BaccaratSuit
  value: number
}
export type BaccaratOutcome = 'Player' | 'Banker' | 'Tie'
export type BaccaratBetType = 'Player' | 'Banker' | 'Tie' | 'Player Pair' | 'Banker Pair'

export interface BaccaratCoup {
  id: string
  coupNumber: number
  outcome: BaccaratOutcome
  playerScore: number
  bankerScore: number
  playerPair: boolean
  bankerPair: boolean
  natural: boolean
}

export interface BigRoadCell {
  col: number
  row: number
  outcome: 'Player' | 'Banker'
  ties: number
  coup: BaccaratCoup
}

export interface BigEyeBoyCell {
  col: number
  row: number
  tone: 'red' | 'blue'
}

const SUITS: BaccaratSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']

function makeShoe(): BaccaratCard[] {
  return shuffle(
    'baccarat:shoe',
    Array.from({ length: 8 }, () =>
      SUITS.flatMap((suit) =>
        RANKS.map((rank) => ({
          rank,
          suit,
          value: rank === 'A' ? 1 : ['10', 'J', 'Q', 'K'].includes(rank) ? 0 : Number(rank),
        })),
      ),
    ).flat(),
  )
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-baccarat') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function computeBaccaratScore(cards: readonly Pick<BaccaratCard, 'value'>[]): number {
  return cards.reduce((sum, card) => sum + card.value, 0) % 10
}

export function shouldBankerDraw(bankerTotal: number, playerThird: number | undefined): boolean {
  if (playerThird === undefined) return bankerTotal <= 5
  if (bankerTotal <= 2) return true
  if (bankerTotal === 3) return playerThird !== 8
  if (bankerTotal === 4) return ![0, 1, 8, 9].includes(playerThird)
  if (bankerTotal === 5) return ![0, 1, 2, 3, 8, 9].includes(playerThird)
  if (bankerTotal === 6) return [6, 7].includes(playerThird)
  return false
}

/** Authentic casino Big Road layout (6 rows, column streak shifts on side change, ties slash last cell). */
export function buildBigRoad(history: readonly BaccaratCoup[], maxRows = 6): BigRoadCell[] {
  const cells: BigRoadCell[] = []
  const occupied = new Set<string>()
  let lastSide: 'Player' | 'Banker' | null = null
  let baseCol = -1
  let curCol = 0
  let curRow = 0

  for (const coup of history) {
    if (coup.outcome === 'Tie') {
      if (cells.length > 0) {
        cells[cells.length - 1] = {
          ...cells[cells.length - 1],
          ties: cells[cells.length - 1].ties + 1,
        }
      }
      continue
    }

    if (lastSide === null) {
      baseCol = 0
      curCol = 0
      curRow = 0
    } else if (coup.outcome === lastSide) {
      const nextRow = curRow + 1
      if (nextRow < maxRows && !occupied.has(`${curCol}:${nextRow}`)) {
        curRow = nextRow
      } else {
        curCol += 1
      }
    } else {
      baseCol += 1
      while (occupied.has(`${baseCol}:0`)) baseCol += 1
      curCol = baseCol
      curRow = 0
    }

    lastSide = coup.outcome
    occupied.add(`${curCol}:${curRow}`)
    cells.push({ col: curCol, row: curRow, outcome: coup.outcome, ties: 0, coup })
  }

  return cells
}

/**
 * Authentic Macau Big Eye Boy derived symmetry road.
 * Red circle = symmetric/repeating shoe rhythm; Blue circle = asymmetric/broken rhythm.
 */
export function buildBigEyeBoy(history: readonly BaccaratCoup[], maxRows = 6): BigEyeBoyCell[] {
  const streakLengths: number[] = []
  const entries: Array<{ streakIdx: number; depth: number }> = []
  let lastSide: 'Player' | 'Banker' | null = null

  for (const coup of history) {
    if (coup.outcome === 'Tie') continue
    if (lastSide === null || coup.outcome !== lastSide) {
      streakLengths.push(1)
      entries.push({ streakIdx: streakLengths.length - 1, depth: 0 })
    } else {
      const idx = streakLengths.length - 1
      streakLengths[idx] += 1
      entries.push({ streakIdx: idx, depth: streakLengths[idx] - 1 })
    }
    lastSide = coup.outcome
  }

  const tones: Array<'red' | 'blue'> = []
  for (const { streakIdx: c, depth: r } of entries) {
    if (c < 1 || (c === 1 && r < 1)) continue
    if (r === 0) {
      if (c < 2) continue
      const symmetric = streakLengths[c - 1] === streakLengths[c - 2]
      tones.push(symmetric ? 'red' : 'blue')
    } else {
      const prevLen = streakLengths[c - 1] ?? 0
      const symmetric = prevLen > r || prevLen <= r - 1
      tones.push(symmetric ? 'red' : 'blue')
    }
  }

  const cells: BigEyeBoyCell[] = []
  const occupied = new Set<string>()
  let lastTone: 'red' | 'blue' | null = null
  let baseCol = -1
  let curCol = 0
  let curRow = 0

  for (const tone of tones) {
    if (lastTone === null) {
      baseCol = 0
      curCol = 0
      curRow = 0
    } else if (tone === lastTone) {
      const nextRow = curRow + 1
      if (nextRow < maxRows && !occupied.has(`${curCol}:${nextRow}`)) {
        curRow = nextRow
      } else {
        curCol += 1
      }
    } else {
      baseCol += 1
      while (occupied.has(`${baseCol}:0`)) baseCol += 1
      curCol = baseCol
      curRow = 0
    }
    lastTone = tone
    occupied.add(`${curCol}:${curRow}`)
    cells.push({ col: curCol, row: curRow, tone })
  }

  return cells
}

const BET_SPECS: ReadonlyArray<{ type: BaccaratBetType; shortLabel: string; payoutLabel: string; multiplier: number; accent: string }> = [
  { type: 'Player', shortLabel: 'PLAYER', payoutLabel: '1 : 1', multiplier: 2, accent: 'border-[#5aa9ff] bg-[#163d70]/80 text-[#a5d2ff]' },
  { type: 'Banker', shortLabel: 'BANKER', payoutLabel: '0.95 : 1', multiplier: 1.95, accent: 'border-[#f4647f] bg-[#74162d]/85 text-[#ffb3c2]' },
  { type: 'Tie', shortLabel: 'TIE', payoutLabel: '8 : 1', multiplier: 9, accent: 'border-[#34d399] bg-[#0b4d38]/85 text-[#86efac]' },
  { type: 'Player Pair', shortLabel: 'P PAIR', payoutLabel: '11 : 1', multiplier: 12, accent: 'border-[#5aa9ff]/80 bg-[#13325c]/80 text-[#a5d2ff]' },
  { type: 'Banker Pair', shortLabel: 'B PAIR', payoutLabel: '11 : 1', multiplier: 12, accent: 'border-[#f4647f]/80 bg-[#5e1225]/80 text-[#ffb3c2]' },
]

function IdleCardSlots({ label }: { label: string }) {
  return (
    <div className="flex min-h-[124px] items-center justify-center gap-2.5" aria-label={label}>
      {[0, 1].map((slot) => (
        <div
          key={slot}
          className="h-[116px] w-[82px] rounded-[11px] border border-dashed border-[#e2c06e]/35 bg-[#250711]/55 shadow-inner sm:h-[126px] sm:w-[88px]"
        />
      ))}
    </div>
  )
}

export function BaccaratGame() {
  const [shoe, setShoe] = useState<BaccaratCard[]>(() => makeShoe())
  const shoeRef = useRef<BaccaratCard[]>(shoe)
  const [player, setPlayer] = useState<BaccaratCard[]>([])
  const [banker, setBanker] = useState<BaccaratCard[]>([])
  const [selection, setSelection] = useState<BaccaratBetType>('Banker')
  const [coups, setCoups] = useState<BaccaratCoup[]>([])
  const coupSeqRef = useRef(0)
  const [selectedCoup, setSelectedCoup] = useState<BaccaratCoup | null>(null)
  const [dealCount, setDealCount] = useState(0)
  const [dealPulse, setDealPulse] = useState(false)
  const [squeezeMode, setSqueezeMode] = useState(false)
  const [squeezing, setSqueezing] = useState(false)
  const [revealedPlayerCount, setRevealedPlayerCount] = useState(0)
  const [revealedBankerCount, setRevealedBankerCount] = useState(0)
  const [message, setMessage] = useState('Banker selected · Place your bet to deal')
  const [naturalBanner, setNaturalBanner] = useState<string | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [stake, setStake] = useState(10)

  const squeezeTimersRef = useRef<number[]>([])
  const dealPulseTimerRef = useRef<number | null>(null)
  const pendingFinalizeRef = useRef<(() => void) | null>(null)

  const turboMode = useWalletStore((state) => state.turboMode)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(98.5, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const activeSpec = BET_SPECS.find((spec) => spec.type === selection) ?? BET_SPECS[1]
  const effectiveSpecMult = oddsPayoutMultiplier(activeSpec.multiplier, 0.985, oddsMode)

  const clearSqueezeTimers = useCallback(() => {
    squeezeTimersRef.current.forEach((id) => window.clearTimeout(id))
    squeezeTimersRef.current = []
  }, [])

  useEffect(
    () => () => {
      clearSqueezeTimers()
      if (dealPulseTimerRef.current !== null) window.clearTimeout(dealPulseTimerRef.current)
    },
    [clearSqueezeTimers],
  )

  const snapRevealSqueeze = useCallback(() => {
    if (!squeezing) return
    clearSqueezeTimers()
    const finalize = pendingFinalizeRef.current
    pendingFinalizeRef.current = null
    finalize?.()
  }, [clearSqueezeTimers, squeezing])

  const play = useCallback(
    (amount: number, allowSqueeze = true): { profit: number; won: boolean } | null => {
      if (squeezing) return null
      const safeStake = round2(Math.max(1, Number.isFinite(amount) ? amount : 10))
      if (!placeStake(safeStake, 'baccarat')) return null

      const cards = shoeRef.current.length < 24 ? makeShoe() : [...shoeRef.current]
      const nextPlayer = [cards.shift()!, cards.shift()!]
      const nextBanker = [cards.shift()!, cards.shift()!]

      const pInit = computeBaccaratScore(nextPlayer)
      const bInit = computeBaccaratScore(nextBanker)
      const playerNatural = pInit >= 8
      const bankerNatural = bInit >= 8

      let playerThird: number | undefined
      if (!playerNatural && !bankerNatural && pInit <= 5) {
        const third = cards.shift()!
        nextPlayer.push(third)
        playerThird = third.value
      }
      if (!playerNatural && !bankerNatural && shouldBankerDraw(bInit, playerThird)) {
        nextBanker.push(cards.shift()!)
      }

      const playerTotal = computeBaccaratScore(nextPlayer)
      const bankerTotal = computeBaccaratScore(nextBanker)
      const outcome: BaccaratOutcome =
        playerTotal > bankerTotal ? 'Player' : playerTotal < bankerTotal ? 'Banker' : 'Tie'
      const playerPair = nextPlayer[0].rank === nextPlayer[1].rank
      const bankerPair = nextBanker[0].rank === nextBanker[1].rank
      const natural = playerNatural || bankerNatural

      let multiplier = 0
      if (selection === 'Tie') {
        multiplier = outcome === 'Tie' ? oddsPayoutMultiplier(9, 0.985, oddsMode) : 0
      } else if (selection === 'Player Pair') {
        multiplier = playerPair ? oddsPayoutMultiplier(12, 0.985, oddsMode) : 0
      } else if (selection === 'Banker Pair') {
        multiplier = bankerPair ? oddsPayoutMultiplier(12, 0.985, oddsMode) : 0
      } else if (selection === outcome) {
        const baseMult = outcome === 'Banker' ? 1.95 : 2
        multiplier = oddsPayoutMultiplier(baseMult, 0.985, oddsMode)
      } else if (outcome === 'Tie') {
        multiplier = 1
      }

      const payout = round2(safeStake * multiplier)
      const net = round2(payout - safeStake)

      shoeRef.current = cards
      setShoe(cards)
      setPlayer(nextPlayer)
      setBanker(nextBanker)
      setStake(safeStake)
      setDealCount((c) => c + 1)

      const finalize = () => {
        if (payout > 0) creditReturn(payout, 'baccarat', { selection, outcome, natural })
        if (payout > safeStake && multiplier >= getBigWinThreshold('baccarat')) {
          setBigWin({ amount: payout, multiplier })
        }

        coupSeqRef.current += 1
        const coupNumber = coupSeqRef.current
        const newCoup: BaccaratCoup = {
          id: `coup-${Date.now()}-${coupNumber}`,
          coupNumber,
          outcome,
          playerScore: playerTotal,
          bankerScore: bankerTotal,
          playerPair,
          bankerPair,
          natural,
        }

        setRevealedPlayerCount(nextPlayer.length)
        setRevealedBankerCount(nextBanker.length)
        setSqueezing(false)
        setCoups((prev) => [...prev, newCoup].slice(-60))
        setSelectedCoup(newCoup)

        if (natural) {
          const winnerSide =
            playerTotal === bankerTotal
              ? `Natural ${playerTotal} Tie`
              : playerTotal > bankerTotal
                ? `Player Natural ${playerTotal}`
                : `Banker Natural ${bankerTotal}`
          setNaturalBanner(winnerSide)
          if (payout > safeStake) {
            const natScore = Math.max(playerTotal, bankerTotal)
            setCutIn({
              id: `bac-natural-${Date.now()}-${coupNumber}`,
              title: `NATURAL ${natScore}!`,
              subtitle: `${outcome} Wins · ${formatCredits(payout)}`,
              badge: 'VIP NATURAL WIN',
              mascotSrc: '/assets/games/hosts/host-baccarat-win.webp',
              accentHex: '#f5cf6b',
              secondaryHex: '#4c0e20',
              durationMs: 1150,
            })
            triggerHaptic('bigWin')
          }
        } else {
          setNaturalBanner(null)
          if (payout > safeStake) {
            triggerHaptic('win')
          }
        }

        const result: BetResult = {
          id: `bac-${Date.now()}-${coupNumber}`,
          game: 'baccarat',
          stake: safeStake,
          payout,
          net,
          multiplier,
          won: payout > safeStake,
          createdAt: Date.now(),
          meta: { outcome, player: playerTotal, banker: bankerTotal, playerPair, bankerPair, natural },
        }
        setResults((old) => [result, ...old].slice(0, 10))
        setMessage(
          outcome === 'Tie' && (selection === 'Player' || selection === 'Banker')
            ? `Tie (${playerTotal}–${bankerTotal}) · Main stake pushed`
            : `${outcome} wins · Player ${playerTotal} vs Banker ${bankerTotal}`,
        )
        playSound(payout > safeStake ? (multiplier >= 9 ? 'bigwin' : 'win') : payout === safeStake ? 'click' : 'lose')
      }

      if (squeezeMode && allowSqueeze && !turboMode) {
        clearSqueezeTimers()
        setSqueezing(true)
        setNaturalBanner(null)
        setRevealedPlayerCount(0)
        setRevealedBankerCount(0)
        setMessage('Squeezing cards… peeling Player & Banker hands')
        playSound('deal')
        pendingFinalizeRef.current = finalize

        const steps: Array<{ delay: number; fn: () => void }> = [
          {
            delay: 320,
            fn: () => {
              setRevealedPlayerCount(1)
              playSound('flip')
            },
          },
          {
            delay: 640,
            fn: () => {
              setRevealedBankerCount(1)
              playSound('flip')
            },
          },
          {
            delay: 1020,
            fn: () => {
              setRevealedPlayerCount(2)
              playSound('flip')
            },
          },
          {
            delay: 1420,
            fn: () => {
              setRevealedBankerCount(2)
              playSound('flip')
            },
          },
        ]
        let cursor = 1420
        if (nextPlayer.length === 3) {
          cursor += 460
          steps.push({
            delay: cursor,
            fn: () => {
              setRevealedPlayerCount(3)
              playSound('flip')
            },
          })
        }
        if (nextBanker.length === 3) {
          cursor += 460
          steps.push({
            delay: cursor,
            fn: () => {
              setRevealedBankerCount(3)
              playSound('flip')
            },
          })
        }
        steps.push({
          delay: cursor + 340,
          fn: () => {
            pendingFinalizeRef.current = null
            finalize()
          },
        })

        squeezeTimersRef.current = steps.map((step) => window.setTimeout(step.fn, step.delay))
      } else {
        if (!turboMode) {
          setDealPulse(true)
          if (dealPulseTimerRef.current !== null) window.clearTimeout(dealPulseTimerRef.current)
          dealPulseTimerRef.current = window.setTimeout(() => {
            dealPulseTimerRef.current = null
            setDealPulse(false)
          }, 260)
        }
        finalize()
      }

      return { profit: net, won: payout > safeStake }
    },
    [clearSqueezeTimers, creditReturn, oddsMode, placeStake, selection, squeezeMode, squeezing, turboMode],
  )

  const handleAutoTick = useCallback(async () => {
    const tickStake = readDockStake(stake)
    const res = play(tickStake, false)
    return res ?? { profit: 0, won: false }
  }, [play, stake])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    play(readDockStake(stake), true)
  }, Boolean(bigWin) || !squeezing)

  const bigRoadCells = useMemo(() => buildBigRoad(coups, 6), [coups])
  const bigRoadCols = useMemo(() => Math.max(14, ...bigRoadCells.map((c) => c.col + 2)), [bigRoadCells])
  const bigRoadMap = useMemo(() => {
    const map = new Map<string, BigRoadCell>()
    bigRoadCells.forEach((cell) => map.set(`${cell.col}:${cell.row}`, cell))
    return map
  }, [bigRoadCells])

  const bigEyeCells = useMemo(() => buildBigEyeBoy(coups, 6), [coups])
  const bigEyeCols = useMemo(() => Math.max(12, ...bigEyeCells.map((c) => c.col + 2)), [bigEyeCells])
  const bigEyeMap = useMemo(() => {
    const map = new Map<string, BigEyeBoyCell>()
    bigEyeCells.forEach((cell) => map.set(`${cell.col}:${cell.row}`, cell))
    return map
  }, [bigEyeCells])

  const stats = useMemo(() => {
    const bankerCount = coups.filter((c) => c.outcome === 'Banker').length
    const playerCount = coups.filter((c) => c.outcome === 'Player').length
    const tieCount = coups.filter((c) => c.outcome === 'Tie').length
    const total = coups.length
    const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0)
    return {
      bankerCount,
      playerCount,
      tieCount,
      bankerPct: pct(bankerCount),
      playerPct: pct(playerCount),
      tiePct: pct(tieCount),
    }
  }, [coups])

  const lastOutcome = !squeezing && coups.length ? coups[coups.length - 1].outcome : null
  const { hostMood, hostCallout } = useMemo<{
    hostMood: TableHostMood
    hostCallout: string | null
  }>(() => {
    if (squeezing || dealPulse) {
      return {
        hostMood: 'deal',
        hostCallout: squeezing ? 'PEELING CARDS…' : 'DEALING COUP…',
      }
    }
    const latestCoup = coups[coups.length - 1]
    const latestRes = results[0]
    if (latestCoup && latestRes) {
      if (latestCoup.natural) {
        const score = Math.max(latestCoup.playerScore, latestCoup.bankerScore)
        return { hostMood: 'bigwin', hostCallout: `NATURAL ${score}!` }
      }
      if (latestCoup.outcome === 'Tie') {
        return {
          hostMood: 'bigwin',
          hostCallout: latestRes.won ? 'TIE 8:1 HIT!' : 'TIE · STAKE PUSHED!',
        }
      }
      if (latestRes.won) {
        return { hostMood: 'win', hostCallout: `${latestCoup.outcome.toUpperCase()} WINS!` }
      }
      return { hostMood: 'bust', hostCallout: `${latestCoup.outcome.toUpperCase()} TAKES COUP` }
    }
    return { hostMood: 'idle', hostCallout: null }
  }, [coups, dealPulse, results, squeezing])
  const visiblePlayerScore =
    player.length > 0 && revealedPlayerCount > 0
      ? computeBaccaratScore(player.slice(0, revealedPlayerCount))
      : null
  const visibleBankerScore =
    banker.length > 0 && revealedBankerCount > 0
      ? computeBaccaratScore(banker.slice(0, revealedBankerCount))
      : null
  const activeChipValue = chipDenominationForAmount(stake)

  const dock = (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold text-[var(--text-secondary)]">VIP Bet Zone</span>
        <span className="font-bold text-[#f5cf6b]">{selection}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {BET_SPECS.map(({ type, payoutLabel, accent }) => (
          <button
            type="button"
            key={type}
            disabled={squeezing}
            onClick={() => {
              playSound('chip')
              setSelection(type)
            }}
            className={`flex flex-col items-center rounded-lg border px-2 py-2 text-[11px] font-bold transition disabled:opacity-45 ${
              selection === type
                ? accent
                : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
            } ${type === 'Tie' ? 'col-span-2' : ''}`}
          >
            <span>{type}</span>
            <span className="text-[10px] opacity-80">{payoutLabel}</span>
          </button>
        ))}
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

  return (
    <GameWorkspace
      game="baccarat"
      onPlay={(amount) => {
        play(amount, true)
      }}
      results={results}
      betDockChildren={dock}
      activeRound={squeezing}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={effectiveSpecMult}
      turboMode={turboMode}
      stake={stake}
      onStakeChange={setStake}
    >
      {/* Luxury Macau Crimson-Gold VIP Baccarat Table */}
      <div className="relative w-full rounded-[28px] border-[3px] border-[#c8a14d]/80 bg-gradient-to-b from-[#2f1419] via-[#1c0a0e] to-[#110508] p-2.5 shadow-[0_24px_60px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,232,163,0.42)] sm:p-3.5">
        <div className="relative flex min-h-[540px] w-full flex-col justify-between gap-4 overflow-hidden rounded-[22px] border border-[#e3c26f]/55 bg-[radial-gradient(ellipse_at_50%_24%,#641326_0%,#3a0a16_56%,#1f050c_100%)] p-4 shadow-[inset_0_0_72px_rgba(0,0,0,0.62),inset_0_1px_0_rgba(255,244,205,0.22)] sm:p-6">
          {/* Gilded oval VIP table inlay & subtle spotlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-3 rounded-[999px] border border-[#e6c46e]/22"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(245,207,107,0.11),transparent_56%)]"
          />

          {/* Top Bar: Live2D Salon Host + Status Pill + Squeeze Mode Toggle + 8-Deck Shoe */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Live2DTableHost
                hostId="baccarat"
                mood={hostMood}
                callout={hostCallout}
                compact
                className="w-full sm:w-auto sm:max-w-[268px]"
              />
              <span className="max-w-full truncate rounded-full border border-[#e2c06e]/40 bg-[#1a050b]/90 px-3.5 py-1.5 text-xs font-bold text-[#f3e7d3] shadow-md">
                {message}
              </span>
              <button
                type="button"
                aria-pressed={squeezeMode}
                onClick={() => {
                  playSound('click')
                  setSqueezeMode((prev) => !prev)
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-extrabold tracking-wide transition ${
                  squeezeMode
                    ? 'border-[#f5cf6b] bg-[#f5cf6b]/20 text-[#fde68a] shadow-[0_0_16px_rgba(245,207,107,0.28)]'
                    : 'border-[#e2c06e]/30 bg-[#1a050b]/85 text-[#d7bca9] hover:text-white'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Squeeze Mode: {squeezeMode ? 'ON' : 'OFF'}</span>
              </button>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-[#e2c06e]/45 bg-[#1a050b]/90 px-3 py-1.5 text-xs shadow-md">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#e2c06e]">
                8-Deck VIP Shoe
              </span>
              <strong className="font-black text-white tabular-nums">{shoe.length}</strong>
            </div>
          </div>

          {/* Floating Squeeze Reveal CTA (out-of-flow so top bar never wraps on mobile) */}
          {squeezing && (
            <button
              type="button"
              onClick={snapRevealSqueeze}
              className="absolute right-4 top-16 z-30 rounded-full border border-[#fde68a] bg-[#f5cf6b] px-3.5 py-1.5 text-[11px] font-black uppercase tracking-wider text-[#1e1204] shadow-xl transition hover:brightness-110"
            >
              Reveal Now
            </button>
          )}

          {/* Natural 8 / Natural 9 Golden Shimmer Callout (floating out-of-flow so cards never shift) */}
          <AnimatePresence>
            {naturalBanner && !squeezing && (
              <motion.div
                key={`${dealCount}-natural`}
                initial={{ opacity: 0, scale: 0.78, y: -8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={turboMode ? { duration: 0.08 } : { type: 'spring', stiffness: 340, damping: 20 }}
                className="pointer-events-none absolute left-1/2 top-14 z-30 inline-flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border-2 border-[#fde68a] bg-gradient-to-r from-[#b8861d] via-[#f8d774] to-[#c49222] px-5 py-1.5 text-xs font-black uppercase tracking-[0.2em] text-[#1c1303] shadow-[0_0_32px_rgba(245,207,107,0.62)]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{naturalBanner}!</span>
                <Sparkles className="h-3.5 w-3.5" />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Player vs Banker VIP Card Presentation Zones */}
          <div className="relative z-10 grid items-stretch gap-4 md:grid-cols-2">
            <div
              className={`rounded-2xl border p-4 transition ${
                lastOutcome === 'Player'
                  ? 'border-[#f5cf6b] bg-[#162742]/65 shadow-[0_0_28px_rgba(90,169,255,0.3)]'
                  : 'border-[#e2c06e]/35 bg-[#20060d]/70'
              }`}
            >
              <div className="mb-3 flex items-center justify-between border-b border-[#e2c06e]/25 pb-2">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#3b82f6] shadow-[0_0_8px_#3b82f6]" />
                  <span className="text-xs font-black uppercase tracking-[0.22em] text-[#93c5fd]">
                    Player
                  </span>
                </div>
                <strong className="rounded-full border border-[#60a5fa]/55 bg-[#0f1d33] px-3 py-0.5 text-sm font-black tabular-nums text-[#93c5fd]">
                  {visiblePlayerScore !== null ? visiblePlayerScore : '—'}
                </strong>
              </div>
              {player.length === 0 ? (
                <IdleCardSlots label="Player card slots" />
              ) : (
                <div className="card-3d-stage flex h-[124px] flex-nowrap items-center justify-center -space-x-3 sm:space-x-0 sm:gap-2.5">
                  {player.map((card, index) => (
                    <div
                      key={`${dealCount}-p-${index}`}
                      className={`card-3d-deal ${lastOutcome === 'Player' ? 'card-3d-win-glow rounded-[11px]' : ''}`}
                      style={{ animationDelay: turboMode ? '0ms' : `${index * 75}ms` }}
                    >
                      <PlayingCard
                        rank={card.rank}
                        suit={card.suit}
                        faceUp={index < revealedPlayerCount}
                        winning={lastOutcome === 'Player'}
                        highlighted={Boolean(naturalBanner && lastOutcome === 'Player')}
                        dealDelay={index * 0.08}
                        dealFrom="shoe"
                        peelReveal={squeezeMode}
                        turbo={turboMode}
                        onClick={squeezing ? snapRevealSqueeze : undefined}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div
              className={`rounded-2xl border p-4 transition ${
                lastOutcome === 'Banker'
                  ? 'border-[#f5cf6b] bg-[#4c0e20]/75 shadow-[0_0_28px_rgba(245,207,107,0.3)]'
                  : 'border-[#e2c06e]/35 bg-[#20060d]/70'
              }`}
            >
              <div className="mb-3 flex items-center justify-between border-b border-[#e2c06e]/25 pb-2">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#ef4466] shadow-[0_0_8px_#ef4466]" />
                  <span className="text-xs font-black uppercase tracking-[0.22em] text-[#fda4af]">
                    Banker
                  </span>
                </div>
                <strong className="rounded-full border border-[#f43f5e]/55 bg-[#320915] px-3 py-0.5 text-sm font-black tabular-nums text-[#fda4af]">
                  {visibleBankerScore !== null ? visibleBankerScore : '—'}
                </strong>
              </div>
              {banker.length === 0 ? (
                <IdleCardSlots label="Banker card slots" />
              ) : (
                <div className="card-3d-stage flex h-[124px] flex-nowrap items-center justify-center -space-x-3 sm:space-x-0 sm:gap-2.5">
                  {banker.map((card, index) => (
                    <div
                      key={`${dealCount}-b-${index}`}
                      className={`card-3d-deal ${lastOutcome === 'Banker' ? 'card-3d-win-glow rounded-[11px]' : ''}`}
                      style={{ animationDelay: turboMode ? '0ms' : `${index * 75}ms` }}
                    >
                      <PlayingCard
                        rank={card.rank}
                        suit={card.suit}
                        faceUp={index < revealedBankerCount}
                        winning={lastOutcome === 'Banker'}
                        highlighted={Boolean(naturalBanner && lastOutcome === 'Banker')}
                        dealDelay={index * 0.08}
                        dealFrom="shoe"
                        peelReveal={squeezeMode}
                        turbo={turboMode}
                        onClick={squeezing ? snapRevealSqueeze : undefined}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Interactive Oval Gilded Macau Felt Betting Zones */}
          <div className="relative z-10 space-y-2">
            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  { type: 'Player' as const, label: 'PLAYER', odds: '1 : 1', ring: 'border-[#60a5fa]/65 hover:border-[#93c5fd]' },
                  { type: 'Tie' as const, label: 'TIE', odds: '8 : 1', ring: 'border-[#34d399]/65 hover:border-[#6ee7b7]' },
                  { type: 'Banker' as const, label: 'BANKER', odds: '0.95 : 1', ring: 'border-[#fb7185]/65 hover:border-[#fda4af]' },
                ] as const
              ).map((zone) => {
                const isActive = selection === zone.type
                return (
                  <button
                    key={zone.type}
                    type="button"
                    disabled={squeezing}
                    onClick={() => {
                      playSound('chip')
                      setSelection(zone.type)
                    }}
                    className={`relative flex min-h-[72px] flex-col items-center justify-center rounded-full border-2 px-3 py-2 transition disabled:opacity-50 ${
                      isActive
                        ? 'border-[#f5cf6b] bg-gradient-to-b from-[#6e152b]/90 to-[#3e0917]/95 shadow-[0_0_24px_rgba(245,207,107,0.34),inset_0_1px_0_rgba(255,244,205,0.3)]'
                        : `${zone.ring} bg-[#250711]/70`
                    }`}
                  >
                    <span className="text-xs font-black tracking-[0.2em] text-[#fcecc2]">
                      {zone.label}
                    </span>
                    <span className="mt-0.5 text-[10px] font-bold text-[#e2c06e]">{zone.odds}</span>
                    {isActive && (
                      <div className="pointer-events-none absolute -right-1 -top-2">
                        <ChipStack value={activeChipValue} count={2} size="sm" animateEntry />
                      </div>
                    )}
                  </button>
                )
              })}
            </div>

            {/* Pair Side-Bet Oval Pills */}
            <div className="mx-auto grid max-w-md grid-cols-2 gap-2.5">
              {(
                [
                  { type: 'Player Pair' as const, label: 'P PAIR', odds: '11 : 1' },
                  { type: 'Banker Pair' as const, label: 'B PAIR', odds: '11 : 1' },
                ] as const
              ).map((pairZone) => {
                const isActive = selection === pairZone.type
                return (
                  <button
                    key={pairZone.type}
                    type="button"
                    disabled={squeezing}
                    onClick={() => {
                      playSound('chip')
                      setSelection(pairZone.type)
                    }}
                    className={`relative flex items-center justify-center gap-2 rounded-full border px-4 py-2 text-[11px] font-black tracking-[0.16em] transition disabled:opacity-50 ${
                      isActive
                        ? 'border-[#f5cf6b] bg-[#f5cf6b]/20 text-[#fde68a] shadow-[0_0_18px_rgba(245,207,107,0.28)]'
                        : 'border-[#e2c06e]/35 bg-[#22060f]/70 text-[#e4ccb6] hover:border-[#e2c06e]/70'
                    }`}
                  >
                    <span>{pairZone.label}</span>
                    <span className="text-[10px] opacity-80">{pairZone.odds}</span>
                    {isActive && (
                      <span className="ml-1 inline-block h-2 w-2 rounded-full bg-[#f5cf6b]" />
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Authentic Live Macau Casino Scoreboards: Bead Plate + Big Road + Big Eye Boy + % Stats */}
          <div className="relative z-10 space-y-3 rounded-2xl border border-[#e2c06e]/40 bg-[#140509]/92 p-3.5 shadow-inner">
            {/* Live Percentage Distribution Bar */}
            <div className="flex min-h-[26px] flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#fda4af] tabular-nums">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#ef4466]" />
                  Banker {stats.bankerCount} ({stats.bankerPct}%)
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-[#93c5fd] tabular-nums">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#3b82f6]" />
                  Player {stats.playerCount} ({stats.playerPct}%)
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-[#6ee7b7] tabular-nums">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#10b981]" />
                  Tie {stats.tieCount} ({stats.tiePct}%)
                </span>
              </div>
              <span className="max-w-full truncate rounded-md border border-[#e2c06e]/25 bg-[#230710] px-2.5 py-0.5 text-[11px] font-semibold text-[#ebd7c3] tabular-nums">
                {selectedCoup
                  ? `Coup #${selectedCoup.coupNumber}: ${selectedCoup.outcome} (P ${selectedCoup.playerScore} – B ${selectedCoup.bankerScore})${selectedCoup.natural ? ' · Natural' : ''}`
                  : 'Deal a coup to inspect roadmap history'}
              </span>
            </div>

            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#2a0c14]">
              <div
                className="h-full bg-[#ef4466] transition-all duration-300"
                style={{ width: `${coups.length > 0 ? stats.bankerPct : 0}%` }}
              />
              <div
                className="h-full bg-[#10b981] transition-all duration-300"
                style={{ width: `${coups.length > 0 ? stats.tiePct : 0}%` }}
              />
              <div
                className="h-full bg-[#3b82f6] transition-all duration-300"
                style={{ width: `${coups.length > 0 ? stats.playerPct : 0}%` }}
              />
            </div>

            <div className="grid gap-3 lg:grid-cols-3">
              {/* Bead Plate */}
              <div className="rounded-xl border border-[#e2c06e]/25 bg-[#1d060d] p-2.5">
                <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#e2c06e]">
                  Bead Plate
                </p>
                <div className="grid grid-flow-col grid-rows-6 gap-1 overflow-x-auto">
                  {Array.from({ length: 48 }, (_, idx) => {
                    const coup = coups[idx]
                    if (!coup) {
                      return (
                        <div
                          key={idx}
                          className="h-5 w-5 rounded border border-[#e2c06e]/15 bg-[#2a0b15]/60"
                        />
                      )
                    }
                    const dotColor =
                      coup.outcome === 'Banker'
                        ? 'bg-[#dc2647] text-white'
                        : coup.outcome === 'Player'
                          ? 'bg-[#2563eb] text-white'
                          : 'bg-[#10b981] text-[#052014]'
                    return (
                      <button
                        type="button"
                        key={coup.id}
                        onClick={() => setSelectedCoup(coup)}
                        title={`Coup #${coup.coupNumber}: ${coup.outcome} (${coup.playerScore}-${coup.bankerScore})`}
                        className={`relative grid h-5 w-5 place-items-center rounded-full text-[9px] font-black transition hover:scale-110 ${dotColor} ${
                          selectedCoup?.id === coup.id ? 'ring-2 ring-[#f5cf6b]' : ''
                        }`}
                      >
                        {coup.outcome[0]}
                        {coup.bankerPair && (
                          <span className="absolute -left-0.5 -top-0.5 h-1.5 w-1.5 rounded-full border border-[#1d060d] bg-[#ef4466]" />
                        )}
                        {coup.playerPair && (
                          <span className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full border border-[#1d060d] bg-[#3b82f6]" />
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Big Road */}
              <div className="rounded-xl border border-[#e2c06e]/25 bg-[#1d060d] p-2.5">
                <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#e2c06e]">
                  Big Road
                </p>
                <div className="overflow-x-auto">
                  <div
                    className="grid grid-rows-6 gap-1"
                    style={{ gridTemplateColumns: `repeat(${bigRoadCols}, 20px)` }}
                  >
                    {Array.from({ length: 6 }, (_, row) =>
                      Array.from({ length: bigRoadCols }, (__, col) => {
                        const cell = bigRoadMap.get(`${col}:${row}`)
                        if (!cell) {
                          return (
                            <div
                              key={`${col}:${row}`}
                              className="h-5 w-5 rounded border border-[#e2c06e]/15 bg-[#2a0b15]/60"
                            />
                          )
                        }
                        const ringColor =
                          cell.outcome === 'Banker'
                            ? 'border-[#ef4466] text-[#fda4af]'
                            : 'border-[#3b82f6] text-[#93c5fd]'
                        return (
                          <button
                            type="button"
                            key={`${col}:${row}`}
                            onClick={() => setSelectedCoup(cell.coup)}
                            title={`Coup #${cell.coup.coupNumber}: ${cell.outcome}${cell.ties ? ` (+${cell.ties} Tie)` : ''}`}
                            className={`relative grid h-5 w-5 place-items-center rounded-full border-[2px] bg-[#17050a] text-[8px] font-black transition hover:scale-110 ${ringColor} ${
                              selectedCoup?.id === cell.coup.id ? 'ring-2 ring-[#f5cf6b]' : ''
                            }`}
                          >
                            {cell.ties > 0 ? (
                              <>
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute h-[2px] w-4 -rotate-45 bg-[#10b981]"
                                />
                                <span className="relative z-10 font-black text-[#6ee7b7]">{cell.ties}</span>
                              </>
                            ) : cell.coup.natural ? (
                              <span className="text-[#f5cf6b]">★</span>
                            ) : (
                              ''
                            )}
                          </button>
                        )
                      }),
                    )}
                  </div>
                </div>
              </div>

              {/* Big Eye Boy (Derived Symmetry Road) */}
              <div className="rounded-xl border border-[#e2c06e]/25 bg-[#1d060d] p-2.5">
                <div className="mb-1.5 flex items-center justify-between">
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#e2c06e]">
                    Big Eye Boy
                  </p>
                  <span className="text-[9px] font-semibold text-[#c5a897]">
                    Red = Symmetry · Blue = Chop
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <div
                    className="grid grid-rows-6 gap-1"
                    style={{ gridTemplateColumns: `repeat(${bigEyeCols}, 18px)` }}
                  >
                    {Array.from({ length: 6 }, (_, row) =>
                      Array.from({ length: bigEyeCols }, (__, col) => {
                        const cell = bigEyeMap.get(`${col}:${row}`)
                        if (!cell) {
                          return (
                            <div
                              key={`eye-${col}:${row}`}
                              className="h-[18px] w-[18px] rounded border border-[#e2c06e]/15 bg-[#2a0b15]/60"
                            />
                          )
                        }
                        return (
                          <div
                            key={`eye-${col}:${row}`}
                            title={cell.tone === 'red' ? 'Symmetric shoe rhythm' : 'Asymmetric / chop rhythm'}
                            className="grid h-[18px] w-[18px] place-items-center"
                          >
                            <span
                              className={`h-3.5 w-3.5 rounded-full border-[2.5px] ${
                                cell.tone === 'red'
                                  ? 'border-[#ef4466] shadow-[0_0_6px_rgba(239,68,102,0.5)]'
                                  : 'border-[#3b82f6] shadow-[0_0_6px_rgba(59,130,246,0.5)]'
                              }`}
                            />
                          </div>
                        )
                      }),
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex min-h-[18px] items-center justify-between text-[11px] text-[#cbb0a0]">
              <span>
                Last return:{' '}
                <strong className="text-[#6ee7b7] tabular-nums">
                  {results.length > 0 ? formatCredits(results[0].payout) : '—'}
                </strong>
              </span>
              <span>
                Active side: <strong className="text-[#fde68a]">{selection}</strong>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md) */}
      <div
        data-mobile-thumb-bar="baccarat-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              {
                type: 'Player' as const,
                label: 'Player 2×',
                activeCls: 'border-[#5aa9ff] bg-[#163d70] text-[#dbeafe]',
              },
              {
                type: 'Tie' as const,
                label: 'Tie 9×',
                activeCls: 'border-[#34d399] bg-[#0b4d38] text-[#d1fae5]',
              },
              {
                type: 'Banker' as const,
                label: 'Banker 1.95×',
                activeCls: 'border-[#f4647f] bg-[#74162d] text-[#ffe4e6]',
              },
            ] as const
          ).map((opt) => (
            <button
              key={opt.type}
              type="button"
              disabled={squeezing}
              onClick={() => {
                triggerHaptic('tap')
                playSound('chip')
                setSelection(opt.type)
              }}
              className={`min-h-[38px] rounded-xl border px-1.5 py-1.5 text-[11px] font-black transition active:scale-[0.97] disabled:opacity-45 ${
                selection === opt.type
                  ? `${opt.activeCls} ring-1 ring-[#f5cf6b]`
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            triggerHaptic('spinKick')
            if (squeezing) snapRevealSqueeze()
            else play(stake, true)
          }}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <span>
            {squeezing
              ? 'Reveal Cards Now'
              : `Deal ${selection} · ${formatCredits(stake)}`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="baccarat"
        gameTitle="Baccarat"
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default BaccaratGame
