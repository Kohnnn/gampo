import { useState } from 'react'
import { Flag, Shield, Sparkles, Swords } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { CardDeckView, ChipStack, PixiTableStage, type PlayingCardProps } from '../../engines/table'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

interface WarCard {
  rank: PlayingCardProps['rank']
  suit: 'clubs' | 'diamonds' | 'hearts' | 'spades'
  value: number
}

const SUITS = ['clubs', 'diamonds', 'hearts', 'spades'] as const
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const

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

function cardLabel(card: WarCard): string {
  return `${card.rank} of ${card.suit}`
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
  const [banner, setBanner] = useState('Place a practice stake to reveal Player vs Dealer cards')
  const [results, setResults] = useState<BetResult[]>([])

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
    setResults((current) => [entry, ...current].slice(0, 8))
  }

  const dealShowdown = (stake: number) => {
    if (phase === 'tie') return
    const sideStake = tieSideBet ? stake : 0
    const totalStake = round2(stake + sideStake)
    if (!placeStake(totalStake, 'war')) return

    const deck = shuffle('war:deal', buildDeck())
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
      setBanner(
        `Player wins! ${cardLabel(playerCard)} beats ${cardLabel(dealerCard)} · +${formatCredits(payout)} practice payout`,
      )
      recordResult(totalStake, payout, 'player-win', payout >= totalStake)
      playSound('win')
      return
    }

    if (playerCard.value < dealerCard.value) {
      setPhase('settled')
      setTone('lose')
      setBanner(`Dealer wins · ${cardLabel(dealerCard)} beats ${cardLabel(playerCard)}`)
      recordResult(totalStake, 0, 'dealer-win', false)
      playSound('lose')
      return
    }

    let sideWin = 0
    if (tieSideBet) {
      sideWin = round2(stake * 11)
      creditReturn(sideWin, 'war', { result: 'tie-side' })
    }
    setPendingStake(stake)
    setInitialTotalStake(totalStake)
    setTieSidePayout(sideWin)
    setPhase('tie')
    setTone('tie')
    setBanner(
      sideWin > 0
        ? `Tie on ${playerCard.rank}s! Tie side stake paid ${formatCredits(sideWin)} — Go to War or Surrender.`
        : `Tie on ${playerCard.rank}s! Choose Go to War (2x stake) or Surrender (half stake back).`,
    )
    playSound('flip')
  }

  const goToWar = () => {
    if (phase !== 'tie' || pendingStake <= 0) return
    if (!placeStake(pendingStake, 'war')) return

    const totalStake = round2(initialTotalStake + pendingStake)
    const remaining = shoe.length >= 5 ? shoe : shuffle('war:tiebreak', buildDeck())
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
      setBanner(
        `War Victory! ${cardLabel(playerWarCard)} ${playerWarCard.value === dealerWarCard.value ? 'ties' : 'beats'} ${cardLabel(dealerWarCard)} · ${formatCredits(warPayout)} practice payout`,
      )
      recordResult(totalStake, totalPayout, 'war-win', true)
      playSound('bigwin')
    } else {
      const totalPayout = tieSidePayout
      setPhase('settled')
      setPendingStake(0)
      setTieSidePayout(0)
      setTone('lose')
      setBanner(
        `Dealer wins the War · ${cardLabel(dealerWarCard)} beats ${cardLabel(playerWarCard)}`,
      )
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
    setBanner(`Surrendered tie · ${formatCredits(refund)} (half stake) returned to your practice balance`)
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
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2.5 text-xs text-[var(--text-primary)] transition hover:border-[var(--accent-gold)]/50">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={tieSideBet}
                disabled={phase === 'tie'}
                onChange={(e) => setTieSideBet(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent-gold)]"
              />
              <span className="font-semibold">Tie Side Stake</span>
            </span>
            <span className="rounded-md bg-[var(--accent-gold)]/20 px-2 py-0.5 text-[11px] font-bold text-[var(--accent-gold)]">
              11x
            </span>
          </label>
          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            Highest card wins (2 low → A high). On a Tie, double your practice stake to Go to War or
            Surrender for half your stake back.
          </p>
        </div>
      }
    >
      <PixiTableStage activeSeat={0}>
        <div className="relative z-10 flex min-h-[450px] flex-col items-center justify-between gap-5 p-5 sm:p-6">
          {/* Top Showdown Telemetry */}
          <div className="flex w-full max-w-2xl items-center justify-between rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-4 py-3 backdrop-blur-md">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--accent-primary)]">
                Player Card
              </p>
              <p className="text-base font-black text-[var(--text-primary)]">
                {phase === 'idle' ? 'Ready' : `${cards[0].rank} (${cards[0].suit})`}
              </p>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold uppercase tracking-[0.18em] ${
                phase === 'tie'
                  ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)] animate-pulse'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
              }`}
            >
              <Swords className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
              {phase === 'tie' ? 'Tie · War Decision' : 'High Card Showdown'}
            </span>

            <div className="text-right">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--accent-gold)]">
                Dealer Card
              </p>
              <p className="text-base font-black text-[var(--text-primary)]">
                {phase === 'idle' ? 'Ready' : `${cards[1].rank} (${cards[1].suit})`}
              </p>
            </div>
          </div>

          {/* Center Player vs Dealer SVG Card Showdown */}
          <div className="grid w-full max-w-2xl grid-cols-[1fr_auto_1fr] items-center gap-4 sm:gap-8">
            <div className="flex flex-col items-center gap-2.5">
              <span className="rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 px-3 py-0.5 text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--accent-primary)]">
                Player
              </span>
              <CardDeckView
                key={`player-${roundId}-${cards[0].rank}-${cards[0].suit}`}
                rank={cards[0].rank}
                suit={cards[0].suit}
                winning={playerWinning || phase === 'tie'}
                turbo={turboMode}
                className="w-24 sm:w-32"
              />
              <ChipStack value={25} count={phase === 'tie' ? 4 : 2} className="mt-1" />
            </div>

            <div className="flex flex-col items-center gap-2">
              <div
                className={`flex h-14 w-14 items-center justify-center rounded-full border-2 text-sm font-black tracking-widest shadow-xl ${
                  phase === 'tie'
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/25 text-[var(--accent-gold)] shadow-[0_0_28px_rgba(255,206,0,0.45)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/90 text-[var(--text-primary)]'
                }`}
              >
                {phase === 'tie' ? 'TIE' : 'VS'}
              </div>
              <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                {phase === 'tie' ? 'War or Fold' : '2 → A'}
              </span>
            </div>

            <div className="flex flex-col items-center gap-2.5">
              <span className="rounded-full border border-[var(--accent-gold)]/45 bg-[var(--accent-gold)]/10 px-3 py-0.5 text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--accent-gold)]">
                Dealer
              </span>
              <CardDeckView
                key={`dealer-${roundId}-${cards[1].rank}-${cards[1].suit}`}
                rank={cards[1].rank}
                suit={cards[1].suit}
                winning={dealerWinning || phase === 'tie'}
                dealDelay={turboMode ? 0 : 0.08}
                turbo={turboMode}
                className="w-24 sm:w-32"
              />
              <div className="h-[34px]" aria-hidden="true" />
            </div>
          </div>

          {/* Crisp Tie Decision Controls + Round Outcome Banner */}
          <div className="flex w-full max-w-2xl flex-col items-center gap-3">
            {phase === 'tie' && (
              <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/10 p-3 shadow-[0_0_30px_rgba(255,206,0,0.2)]">
                <button
                  type="button"
                  disabled={!canAffordWar}
                  onClick={goToWar}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-gold)] px-5 py-2.5 text-sm font-black text-[var(--bg-canvas)] shadow-[0_0_20px_rgba(255,206,0,0.4)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Swords className="h-4 w-4" />
                  Go to War (2x stake · +{formatCredits(pendingStake)})
                </button>
                <button
                  type="button"
                  onClick={surrenderTie}
                  className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-5 py-2.5 text-sm font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
                >
                  <Flag className="h-4 w-4 text-[var(--accent-danger)]" />
                  Surrender (half stake back · {formatCredits(round2(pendingStake / 2))})
                </button>
              </div>
            )}

            <div
              className={`inline-flex items-center gap-2 rounded-full border px-5 py-2 text-xs font-semibold sm:text-sm ${
                tone === 'win'
                  ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : tone === 'lose'
                    ? 'border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                    : tone === 'tie'
                      ? 'border-[var(--accent-gold)]/65 bg-[var(--accent-gold)]/20 text-[var(--text-primary)]'
                      : tone === 'surrender'
                        ? 'border-[var(--accent-secondary)]/45 bg-[var(--accent-secondary)]/15 text-[#7cc4ff]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)]/75 text-[var(--text-secondary)]'
              }`}
            >
              {tone === 'surrender' ? (
                <Shield className="h-4 w-4 shrink-0 text-[#7cc4ff]" />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent-gold)]" />
              )}
              <span>{banner}</span>
            </div>
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}
