import { useCallback, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { ChipStack, PixiTableStage, PlayingCard } from '../../engines/table'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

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
        // Dragon tail turns right along the bottom/blocked row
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

const BET_SPECS: ReadonlyArray<{ type: BaccaratBetType; payoutLabel: string; multiplier: number; accent: string }> = [
  { type: 'Player', payoutLabel: '1 : 1', multiplier: 2, accent: 'border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/20 text-[#7cc4ff]' },
  { type: 'Banker', payoutLabel: '0.95 : 1', multiplier: 1.95, accent: 'border-[var(--accent-danger)] bg-[var(--accent-danger)]/20 text-[#ff8fa3]' },
  { type: 'Tie', payoutLabel: '8 : 1', multiplier: 9, accent: 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]' },
  { type: 'Player Pair', payoutLabel: '11 : 1', multiplier: 12, accent: 'border-[var(--accent-secondary)]/75 bg-[var(--accent-secondary)]/15 text-[#7cc4ff]' },
  { type: 'Banker Pair', payoutLabel: '11 : 1', multiplier: 12, accent: 'border-[var(--accent-danger)]/75 bg-[var(--accent-danger)]/15 text-[#ff8fa3]' },
]

function IdleBaccaratSlots({ label }: { label: string }) {
  return (
    <div className="flex min-h-[118px] items-center justify-center gap-3" aria-label={label}>
      {[0, 1].map((slot) => (
        <div
          key={slot}
          className="relative aspect-[0.714] w-20 overflow-hidden rounded-xl border border-[#d2ae58]/70 bg-[var(--bg-canvas)] shadow-[0_12px_26px_rgba(0,0,0,0.5)]"
          style={{ transform: slot === 0 ? 'rotate(-2deg)' : 'rotate(2deg)' }}
        >
          <img
            src="/assets/games/cards/card-back-lux.webp"
            alt="Facedown luxury baccarat card"
            className="h-full w-full object-cover opacity-90"
            draggable={false}
          />
          <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-gold-300/25" />
        </div>
      ))}
    </div>
  )
}

function ShoeStack({ remaining }: { remaining: number }) {
  return (
    <div className="hidden items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-3 py-1.5 sm:flex">
      <div className="relative h-10 w-8">
        {[0, 1, 2].map((layer) => (
          <img
            key={layer}
            src="/assets/games/cards/card-back-lux.webp"
            alt=""
            aria-hidden="true"
            className="absolute h-10 w-7 rounded-[4px] border border-[#d2ae58]/80 object-cover shadow-md"
            style={{ left: layer * 2, top: -layer }}
            draggable={false}
          />
        ))}
      </div>
      <div className="text-left leading-tight">
        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--text-muted)]">8-Deck Shoe</p>
        <p className="text-xs font-extrabold tabular-nums text-[var(--text-primary)]">{remaining} cards</p>
      </div>
    </div>
  )
}

function CardRow({
  cards,
  idleLabel,
  winning,
  dealRound,
  turbo,
}: {
  cards: BaccaratCard[]
  idleLabel: string
  winning: boolean
  dealRound: number
  turbo: boolean
}) {
  if (cards.length === 0) return <IdleBaccaratSlots label={idleLabel} />
  return (
    <div className="flex min-h-[118px] flex-wrap items-center justify-center gap-2.5">
      {cards.map((card, index) => (
        <motion.div
          key={`${dealRound}-${card.rank}-${card.suit}-${index}`}
          initial={turbo ? { opacity: 0, y: -8, scale: 0.94 } : { opacity: 0, rotateY: 180, y: -24, scale: 0.84 }}
          animate={{ opacity: 1, rotateY: 0, y: 0, scale: 1 }}
          transition={
            turbo
              ? { duration: 0.1, delay: index * 0.02 }
              : { type: 'spring', stiffness: 220, damping: 20, delay: index * 0.14 }
          }
        >
          <PlayingCard
            rank={card.rank}
            suit={card.suit}
            winning={winning}
            dealDelay={0}
            turbo={turbo}
          />
        </motion.div>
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
  const [message, setMessage] = useState('Banker selected · Click Place Practice Stake to deal')
  const [naturalBanner, setNaturalBanner] = useState<string | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [stake, setStake] = useState(10)

  const turboMode = useWalletStore((state) => state.turboMode)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)

  const activeSpec = BET_SPECS.find((spec) => spec.type === selection) ?? BET_SPECS[1]

  const play = useCallback((amount: number): { profit: number; won: boolean } | null => {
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
      multiplier = outcome === 'Tie' ? 9 : 0
    } else if (selection === 'Player Pair') {
      multiplier = playerPair ? 12 : 0
    } else if (selection === 'Banker Pair') {
      multiplier = bankerPair ? 12 : 0
    } else if (selection === outcome) {
      multiplier = outcome === 'Banker' ? 1.95 : 2
    } else if (outcome === 'Tie') {
      // Standard Punto Banco rule: Player / Banker main stakes push on Tie
      multiplier = 1
    }

    const payout = round2(safeStake * multiplier)
    if (payout > 0) creditReturn(payout, 'baccarat', { selection, outcome, natural })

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

    shoeRef.current = cards
    setShoe(cards)
    setPlayer(nextPlayer)
    setBanker(nextBanker)
    setStake(safeStake)
    setDealCount((c) => c + 1)
    setCoups((prev) => [...prev, newCoup].slice(-60))
    setSelectedCoup(newCoup)

    if (natural) {
      const winnerSide =
        playerTotal === bankerTotal
          ? 'Natural Tie'
          : playerTotal > bankerTotal
            ? `Player Natural ${playerTotal}`
            : `Banker Natural ${bankerTotal}`
      setNaturalBanner(winnerSide)
    } else {
      setNaturalBanner(null)
    }

    const net = round2(payout - safeStake)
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
        ? `Tie (${playerTotal}-${bankerTotal}) · Main stake pushed`
        : `${outcome} wins · Player ${playerTotal} vs Banker ${bankerTotal}`,
    )
    playSound(payout > safeStake ? (multiplier >= 9 ? 'bigwin' : 'win') : payout === safeStake ? 'click' : 'lose')
    return { profit: net, won: payout > safeStake }
  }, [creditReturn, placeStake, selection])

  const handleAutoTick = useCallback(async () => {
    const tickStake = readDockStake(stake)
    const res = play(tickStake)
    return res ?? { profit: 0, won: false }
  }, [play, stake])

  const bigRoadCells = useMemo(() => buildBigRoad(coups, 6), [coups])
  const bigRoadCols = useMemo(() => Math.max(14, ...bigRoadCells.map((c) => c.col + 2)), [bigRoadCells])
  const bigRoadMap = useMemo(() => {
    const map = new Map<string, BigRoadCell>()
    bigRoadCells.forEach((cell) => map.set(`${cell.col}:${cell.row}`, cell))
    return map
  }, [bigRoadCells])

  const stats = useMemo(() => {
    const bankerCount = coups.filter((c) => c.outcome === 'Banker').length
    const playerCount = coups.filter((c) => c.outcome === 'Player').length
    const tieCount = coups.filter((c) => c.outcome === 'Tie').length
    return { bankerCount, playerCount, tieCount }
  }, [coups])

  const lastOutcome = coups.length ? coups[coups.length - 1].outcome : null

  const dock = (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <ChipStack value={25} count={Math.max(1, Math.min(5, Math.ceil(stake / 25)))} />
          <span>Punto Banco</span>
        </div>
        <span className="font-bold text-[var(--accent-gold)]">{selection}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {BET_SPECS.map(({ type, payoutLabel, accent }) => (
          <button
            type="button"
            key={type}
            onClick={() => {
              playSound('chip')
              setSelection(type)
            }}
            className={`flex flex-col items-center rounded-lg border px-2 py-2 text-[11px] font-bold transition ${
              selection === type
                ? accent
                : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
            } ${type === 'Tie' ? 'col-span-2' : ''}`}
          >
            <span>{type}</span>
            <span className="text-[10px] opacity-80">{payoutLabel}</span>
          </button>
        ))}
      </div>
    </div>
  )

  return (
    <GameWorkspace
      game="baccarat"
      onPlay={(amount) => {
        play(amount)
      }}
      results={results}
      betDockChildren={dock}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={activeSpec.multiplier}
      turboMode={turboMode}
    >
      <PixiTableStage>
        <div className="relative z-10 flex min-h-[500px] flex-col justify-between gap-4 p-5">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.26em] text-[var(--accent-gold)]">
                Baccarat Pro · Punto Banco
              </p>
              <h2 className="text-lg font-black text-[var(--text-primary)]">Live Bead Plate &amp; Big Road</h2>
            </div>
            <div className="flex items-center gap-3">
              <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-3.5 py-1.5 text-xs font-bold text-[var(--accent-gold)]">
                {message}
              </span>
              <ShoeStack remaining={shoe.length} />
            </div>
          </div>

          {/* Natural 8 / 9 Callout */}
          <AnimatePresence>
            {naturalBanner && (
              <motion.div
                key={`${dealCount}-natural`}
                initial={{ opacity: 0, scale: 0.9, y: -8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={turboMode ? { duration: 0.1 } : undefined}
                className="mx-auto inline-flex items-center gap-2 rounded-full border border-[var(--accent-gold)]/70 bg-[var(--accent-gold)]/15 px-4 py-1 text-xs font-black uppercase tracking-widest text-[var(--accent-gold)] shadow-[0_0_24px_rgba(255,206,0,0.28)]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {naturalBanner}!
              </motion.div>
            )}
          </AnimatePresence>

          {/* Player vs Banker Card Zones */}
          <div className="grid items-stretch gap-4 md:grid-cols-2">
            <div
              onClick={() => setSelection('Player')}
              className={`cursor-pointer rounded-2xl border p-4 backdrop-blur-[2px] transition ${
                lastOutcome === 'Player'
                  ? 'border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/20 shadow-[0_0_28px_rgba(20,117,225,0.28)]'
                  : selection === 'Player' || selection === 'Player Pair'
                    ? 'border-[var(--accent-secondary)]/75 bg-[var(--bg-canvas)]/80'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/65'
              }`}
            >
              <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#7cc4ff]">Player</span>
                <strong className="rounded-md border border-[var(--accent-secondary)]/50 bg-[var(--bg-canvas)] px-2.5 py-0.5 text-sm font-black tabular-nums text-[#7cc4ff]">
                  {player.length ? computeBaccaratScore(player) : '—'}
                </strong>
              </div>
              <CardRow
                cards={player}
                idleLabel="Player facedown ready cards"
                winning={lastOutcome === 'Player'}
                dealRound={dealCount}
                turbo={turboMode}
              />
            </div>

            <div
              onClick={() => setSelection('Banker')}
              className={`cursor-pointer rounded-2xl border p-4 backdrop-blur-[2px] transition ${
                lastOutcome === 'Banker'
                  ? 'border-[var(--accent-danger)] bg-[var(--accent-danger)]/20 shadow-[0_0_28px_rgba(237,65,99,0.28)]'
                  : selection === 'Banker' || selection === 'Banker Pair'
                    ? 'border-[var(--accent-danger)]/75 bg-[var(--bg-canvas)]/80'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/65'
              }`}
            >
              <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#ff8fa3]">Banker</span>
                <strong className="rounded-md border border-[var(--accent-danger)]/50 bg-[var(--bg-canvas)] px-2.5 py-0.5 text-sm font-black tabular-nums text-[#ff8fa3]">
                  {banker.length ? computeBaccaratScore(banker) : '—'}
                </strong>
              </div>
              <CardRow
                cards={banker}
                idleLabel="Banker facedown ready cards"
                winning={lastOutcome === 'Banker'}
                dealRound={dealCount}
                turbo={turboMode}
              />
            </div>
          </div>

          {/* Authentic Interactive Scoreboards: Bead Plate & Big Road */}
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/95 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-extrabold uppercase tracking-wider text-[var(--text-primary)]">Scoreboards</span>
                <span className="inline-flex items-center gap-1 font-bold text-[#ff8fa3]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent-danger)]" /> Banker {stats.bankerCount}
                </span>
                <span className="inline-flex items-center gap-1 font-bold text-[#7cc4ff]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent-secondary)]" /> Player {stats.playerCount}
                </span>
                <span className="inline-flex items-center gap-1 font-bold text-[var(--accent-primary)]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent-primary)]" /> Tie {stats.tieCount}
                </span>
              </div>
              {selectedCoup && (
                <span className="rounded-md bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums">
                  Coup #{selectedCoup.coupNumber}: {selectedCoup.outcome} (P {selectedCoup.playerScore} – B {selectedCoup.bankerScore})
                  {selectedCoup.natural ? ' · Natural' : ''}
                </span>
              )}
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              {/* Bead Plate (6 rows × 10 cols, column-major fill) */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5">
                <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-widest text-[var(--text-muted)]">
                  Bead Plate
                </p>
                <div className="grid grid-flow-col grid-rows-6 gap-1 overflow-x-auto">
                  {Array.from({ length: 60 }, (_, idx) => {
                    const coup = coups[idx]
                    if (!coup) {
                      return <div key={idx} className="h-6 w-6 rounded border border-[var(--border)]/60 bg-[var(--bg-canvas)]/60" />
                    }
                    const dotColor =
                      coup.outcome === 'Banker'
                        ? 'bg-[var(--accent-danger)] text-white'
                        : coup.outcome === 'Player'
                          ? 'bg-[var(--accent-secondary)] text-white'
                          : 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    return (
                      <button
                        type="button"
                        key={coup.id}
                        onClick={() => setSelectedCoup(coup)}
                        title={`Coup #${coup.coupNumber}: ${coup.outcome} (${coup.playerScore}-${coup.bankerScore})`}
                        className={`relative grid h-6 w-6 place-items-center rounded-full text-[10px] font-black transition hover:scale-110 ${dotColor} ${
                          selectedCoup?.id === coup.id ? 'ring-2 ring-[var(--accent-gold)]' : ''
                        }`}
                      >
                        {coup.outcome[0]}
                        {coup.bankerPair && (
                          <span className="absolute -left-0.5 -top-0.5 h-2 w-2 rounded-full border border-[var(--bg-canvas)] bg-[var(--accent-danger)]" />
                        )}
                        {coup.playerPair && (
                          <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-[var(--bg-canvas)] bg-[var(--accent-secondary)]" />
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Big Road (6 rows × dynamic streak columns) */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5">
                <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-widest text-[var(--text-muted)]">
                  Big Road (Streaks)
                </p>
                <div className="overflow-x-auto">
                  <div
                    className="grid grid-rows-6 gap-1"
                    style={{ gridTemplateColumns: `repeat(${bigRoadCols}, 24px)` }}
                  >
                    {Array.from({ length: 6 }, (_, row) =>
                      Array.from({ length: bigRoadCols }, (__, col) => {
                        const cell = bigRoadMap.get(`${col}:${row}`)
                        if (!cell) {
                          return (
                            <div
                              key={`${col}:${row}`}
                              className="h-6 w-6 rounded border border-[var(--border)]/60 bg-[var(--bg-canvas)]/60"
                            />
                          )
                        }
                        const ringColor =
                          cell.outcome === 'Banker'
                            ? 'border-[var(--accent-danger)] text-[#ff8fa3]'
                            : 'border-[var(--accent-secondary)] text-[#7cc4ff]'
                        return (
                          <button
                            type="button"
                            key={`${col}:${row}`}
                            onClick={() => setSelectedCoup(cell.coup)}
                            title={`Coup #${cell.coup.coupNumber}: ${cell.outcome}${cell.ties ? ` (+${cell.ties} Tie)` : ''}`}
                            className={`relative grid h-6 w-6 place-items-center rounded-full border-[2.5px] bg-[var(--bg-canvas)] text-[9px] font-black transition hover:scale-110 ${ringColor} ${
                              selectedCoup?.id === cell.coup.id ? 'ring-2 ring-[var(--accent-gold)]' : ''
                            }`}
                          >
                            {cell.ties > 0 ? (
                              <span className="font-black text-[var(--accent-primary)]">{cell.ties}</span>
                            ) : (
                              cell.coup.natural ? '★' : ''
                            )}
                          </button>
                        )
                      }),
                    )}
                  </div>
                </div>
              </div>
            </div>

            {results.length > 0 && (
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Last practice payout: <strong className="text-[var(--accent-primary)]">{formatCredits(results[0].payout)}</strong></span>
                <span>Active selection: <strong className="text-[var(--text-primary)]">{selection}</strong></span>
              </div>
            )}
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}

export default BaccaratGame
