import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Flag, Swords } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

type WarSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'

interface WarCard {
  rank: '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'A'
  suit: WarSuit
  value: number
}

const SUITS: readonly WarSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const
const SUIT_SYMBOL: Record<WarSuit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

const INITIAL_SHOWDOWN: [WarCard, WarCard] = [
  { rank: 'A', suit: 'spades', value: 14 },
  { rank: 'K', suit: 'hearts', value: 13 },
]

function buildDeck(): WarCard[] {
  return SUITS.flatMap((suit) =>
    RANKS.map((rank, index) => ({
      suit,
      rank,
      value: index + 2,
    })),
  )
}

function CrispWarCard({
  card,
  highlight,
  turbo,
}: {
  card: WarCard
  highlight: 'win' | 'tie' | 'neutral'
  turbo: boolean
}) {
  const red = card.suit === 'hearts' || card.suit === 'diamonds'
  const symbol = SUIT_SYMBOL[card.suit]
  const toneClass = red ? 'text-[#dc2626]' : 'text-[#0f172a]'
  const ringClass =
    highlight === 'win'
      ? 'ring-2 ring-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.36)]'
      : highlight === 'tie'
        ? 'ring-2 ring-[var(--accent-gold)] shadow-[0_0_24px_rgba(255,206,0,0.4)]'
        : ''

  return (
    <motion.div
      initial={turbo ? { opacity: 0, scale: 0.94 } : { opacity: 0, y: -20, rotateY: -28, scale: 0.88 }}
      animate={{ opacity: 1, y: 0, rotateY: 0, scale: 1 }}
      transition={turbo ? { duration: 0.08 } : { type: 'spring', stiffness: 280, damping: 22 }}
      aria-label={`${card.rank} of ${card.suit}`}
      className={`relative flex h-[156px] w-[110px] shrink-0 select-none flex-col justify-between overflow-hidden rounded-[12px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] to-[#f4f7fa] p-2.5 shadow-[0_16px_32px_rgba(0,0,0,0.48),inset_0_1px_0_#ffffff] sm:h-[176px] sm:w-[124px] sm:p-3 ${toneClass} ${ringClass}`}
    >
      <div className="flex flex-col items-start leading-none">
        <span className="text-[22px] font-black tracking-tight sm:text-[24px]">{card.rank}</span>
        <span className="mt-0.5 text-[16px] leading-none sm:text-[18px]">{symbol}</span>
      </div>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className="text-[52px] leading-none opacity-95 sm:text-[58px]">{symbol}</span>
      </div>
      <div className="flex rotate-180 flex-col items-start self-end leading-none">
        <span className="text-[22px] font-black tracking-tight sm:text-[24px]">{card.rank}</span>
        <span className="mt-0.5 text-[16px] leading-none sm:text-[18px]">{symbol}</span>
      </div>
    </motion.div>
  )
}

type WarPhase = 'idle' | 'tie' | 'settled'
type OutcomeTone = 'idle' | 'win' | 'lose' | 'tie' | 'surrender'

export function CasinoWarGame() {
  const [phase, setPhase] = useState<WarPhase>('idle')
  const [cards, setCards] = useState<[WarCard, WarCard]>(INITIAL_SHOWDOWN)
  const [shoe, setShoe] = useState<WarCard[]>([])
  const [tieSideBet, setTieSideBet] = useState(false)
  const [pendingStake, setPendingStake] = useState(0)
  const [initialTotalStake, setInitialTotalStake] = useState(0)
  const [tieSidePayout, setTieSidePayout] = useState(0)
  const [roundId, setRoundId] = useState(0)
  const [tone, setTone] = useState<OutcomeTone>('idle')
  const [banner, setBanner] = useState('Place a practice stake to deal Player vs Dealer')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const recordResult = (
    totalStake: number,
    totalPayout: number,
    outcome: string,
    won: boolean,
  ) => {
    const mult = totalStake > 0 ? round2(totalPayout / totalStake) : 0
    const entry: BetResult = {
      id: `war-${Date.now()}-${roundId + 1}`,
      game: 'war',
      stake: totalStake,
      payout: totalPayout,
      net: round2(totalPayout - totalStake),
      multiplier: mult,
      won,
      createdAt: Date.now(),
      meta: { outcome },
    }
    setResults((current) => [entry, ...current].slice(0, 10))
  }

  const dealShowdown = (stake: number) => {
    if (phase === 'tie') return
    const sideStake = tieSideBet ? stake : 0
    const totalStake = round2(stake + sideStake)
    if (!placeStake(totalStake, 'war')) return
    setBigWin(null)

    const deck = shuffle(`war:deal:${Date.now()}`, buildDeck())
    const playerCard = deck[0]
    const dealerCard = deck[1]
    setCards([playerCard, dealerCard])
    setShoe(deck.slice(2))
    setRoundId((current) => current + 1)
    playSound('deal')

    if (playerCard.value > dealerCard.value) {
      const payout = round2(stake * 2)
      creditReturn(payout, 'war', { result: 'player' })
      setPhase('settled')
      setTone('win')
      setBanner(`Player wins (${playerCard.rank} > ${dealerCard.rank}) · +${formatCredits(payout)}`)
      recordResult(totalStake, payout, 'player-win', payout >= totalStake)
      playSound('win')
      return
    }

    if (playerCard.value < dealerCard.value) {
      setPhase('settled')
      setTone('lose')
      setBanner(`Dealer wins (${dealerCard.rank} > ${playerCard.rank})`)
      recordResult(totalStake, 0, 'dealer-win', false)
      playSound('lose')
      return
    }

    let sideWin = 0
    if (tieSideBet) {
      sideWin = round2(stake * 11)
      creditReturn(sideWin, 'war', { result: 'tie-side' })
      setBigWin({ amount: sideWin, multiplier: 11 })
    }
    setPendingStake(stake)
    setInitialTotalStake(totalStake)
    setTieSidePayout(sideWin)
    setPhase('tie')
    setTone('tie')
    setBanner(
      sideWin > 0
        ? `Tie on ${playerCard.rank}s! Side stake paid ${formatCredits(sideWin)} — War or Surrender`
        : `Tie on ${playerCard.rank}s — Go to War (2×) or Surrender (½ back)`,
    )
    playSound('flip')
  }

  const goToWar = () => {
    if (phase !== 'tie' || pendingStake <= 0) return
    if (!placeStake(pendingStake, 'war')) return

    const totalStake = round2(initialTotalStake + pendingStake)
    const remaining = shoe.length >= 5 ? shoe : shuffle(`war:tiebreak:${Date.now()}`, buildDeck())
    const playerWarCard = remaining[3]
    const dealerWarCard = remaining[4]
    setCards([playerWarCard, dealerWarCard])
    setRoundId((current) => current + 1)
    playSound('flip')

    if (playerWarCard.value >= dealerWarCard.value) {
      const warPayout = round2(pendingStake * 3)
      const totalPayout = round2(warPayout + tieSidePayout)
      creditReturn(warPayout, 'war', { result: 'war-win' })
      setPhase('settled')
      setPendingStake(0)
      setTieSidePayout(0)
      setTone('win')
      setBanner(`War Victory (${playerWarCard.rank} vs ${dealerWarCard.rank}) · ${formatCredits(warPayout)}`)
      recordResult(totalStake, totalPayout, 'war-win', true)
      if (totalStake > 0 && totalPayout / totalStake >= 5) {
        setBigWin({ amount: totalPayout, multiplier: round2(totalPayout / totalStake) })
      }
      playSound('bigwin')
    } else {
      const totalPayout = tieSidePayout
      setPhase('settled')
      setPendingStake(0)
      setTieSidePayout(0)
      setTone('lose')
      setBanner(`Dealer wins War (${dealerWarCard.rank} > ${playerWarCard.rank})`)
      recordResult(totalStake, totalPayout, 'war-loss', totalPayout > totalStake)
      playSound('lose')
    }
  }

  const surrenderTie = () => {
    if (phase !== 'tie' || pendingStake <= 0) return
    const refund = round2(pendingStake / 2)
    creditReturn(refund, 'war', { result: 'surrender' })
    const totalPayout = round2(refund + tieSidePayout)

    setPhase('settled')
    setPendingStake(0)
    setTieSidePayout(0)
    setTone('surrender')
    setBanner(`Surrendered · ${formatCredits(refund)} returned`)
    recordResult(initialTotalStake, totalPayout, 'surrender', totalPayout >= initialTotalStake)
    playSound('cashout')
  }

  const playerWinning = phase === 'settled' && tone === 'win'
  const dealerWinning = phase === 'settled' && tone === 'lose'
  const canAffordWar = balance >= pendingStake

  return (
    <GameWorkspace
      game="war"
      onPlay={dealShowdown}
      activeRound={phase === 'tie'}
      results={results}
      supportsAuto={false}
      expectedMultiplier={2}
      turboMode={turboMode}
      betDockChildren={
        <div className="space-y-2.5">
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2.5 text-xs text-[var(--text-primary)] transition hover:border-[var(--accent-gold)]/50">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={tieSideBet}
                disabled={phase === 'tie'}
                onChange={(e) => setTieSideBet(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent-gold)]"
              />
              <span className="font-bold">Tie Side Stake</span>
            </span>
            <span className="rounded bg-[var(--accent-gold)]/20 px-2 py-0.5 text-[11px] font-black text-[var(--accent-gold)]">
              11×
            </span>
          </label>
          {phase === 'tie' && (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!canAffordWar}
                onClick={goToWar}
                className="rounded-lg bg-[var(--accent-gold)] py-2 text-xs font-black text-[#171204] transition hover:brightness-110 disabled:opacity-40"
              >
                Go to War
              </button>
              <button
                type="button"
                onClick={surrenderTie}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
              >
                Surrender
              </button>
            </div>
          )}
        </div>
      }
    >
      {/* Sleek Dark-Slate Stake Felt */}
      <div className="relative flex min-h-[460px] w-full flex-col items-center justify-between gap-5 overflow-hidden rounded-2xl border border-[var(--border)] bg-[radial-gradient(ellipse_at_50%_32%,var(--bg-surface)_0%,var(--bg-canvas)_74%)] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_50px_rgba(0,0,0,0.45)] sm:p-6">
        {/* Top Row: Status Pill + Recent Results Strip */}
        <div className="relative z-10 flex w-full flex-wrap items-center justify-between gap-2">
          <span
            className={`rounded-full border px-3.5 py-1 text-xs font-bold ${
              tone === 'win'
                ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : tone === 'lose'
                  ? 'border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                  : tone === 'tie'
                    ? 'border-[var(--accent-gold)]/70 bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)]/90 text-[var(--text-secondary)]'
            }`}
          >
            {banner}
          </span>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Center Crisp Ivory Card Showdown */}
        <div className="relative z-10 grid w-full max-w-2xl grid-cols-[1fr_auto_1fr] items-center gap-4 sm:gap-8">
          <div className="flex flex-col items-center gap-3">
            <span className="rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
              Player
            </span>
            <CrispWarCard
              key={`player-${roundId}-${cards[0].rank}-${cards[0].suit}`}
              card={cards[0]}
              highlight={phase === 'tie' ? 'tie' : playerWinning ? 'win' : 'neutral'}
              turbo={turboMode}
            />
          </div>

          <div className="flex flex-col items-center gap-2">
            <div
              className={`grid h-14 w-14 place-items-center rounded-full border-2 text-sm font-black tracking-widest shadow-xl ${
                phase === 'tie'
                  ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-primary)]'
              }`}
            >
              {phase === 'tie' ? 'TIE' : 'VS'}
            </div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">
              2 → A
            </span>
          </div>

          <div className="flex flex-col items-center gap-3">
            <span className="rounded-full border border-[var(--accent-gold)]/45 bg-[var(--accent-gold)]/10 px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[var(--accent-gold)]">
              Dealer
            </span>
            <CrispWarCard
              key={`dealer-${roundId}-${cards[1].rank}-${cards[1].suit}`}
              card={cards[1]}
              highlight={phase === 'tie' ? 'tie' : dealerWinning ? 'win' : 'neutral'}
              turbo={turboMode}
            />
          </div>
        </div>

        {/* Bottom Tie Action Controls (when in Tie state) */}
        <div className="relative z-10 flex min-h-[52px] items-center justify-center">
          {phase === 'tie' ? (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={!canAffordWar}
                onClick={goToWar}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-gold)] px-5 py-2.5 text-xs font-black text-[#171204] shadow-[0_0_20px_rgba(255,206,0,0.35)] transition hover:brightness-110 disabled:opacity-45"
              >
                <Swords className="h-4 w-4" />
                Go to War (+{formatCredits(pendingStake)})
              </button>
              <button
                type="button"
                onClick={surrenderTie}
                className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-5 py-2.5 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
              >
                <Flag className="h-4 w-4 text-[var(--accent-danger)]" />
                Surrender ({formatCredits(round2(pendingStake / 2))} back)
              </button>
            </div>
          ) : (
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">
              High card wins 2× · Tie triggers War or ½ Surrender
            </span>
          )}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
