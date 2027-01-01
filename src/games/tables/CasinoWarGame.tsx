import { useState } from 'react'
import { Flag, Shield, Sparkles, Swords } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { CardDeckView, ChipStack, PixiTableStage, type PlayingCardProps } from '../../engines/table'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { settleCasinoWarBattle, settleCasinoWarShowdown } from '../../core/gameMath'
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
  const [banner, setBanner] = useState('Place a practice bet to reveal Player vs Dealer cards')
  const [results, setResults] = useState<BetResult[]>([])

  const balance = useWalletStore((s) => s.balance)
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

    const showdown = settleCasinoWarShowdown(playerCard.value, dealerCard.value, stake, tieSideBet)
    if (showdown.outcome === 'player') {
      const payout = showdown.mainPayout
      creditReturn(payout, 'war', { result: 'player' })
      setPhase('settled')
      setTone('win')
      setBanner(
        `Player wins! ${cardLabel(playerCard)} beats ${cardLabel(dealerCard)} · +${formatCredits(payout)} return`,
      )
      recordResult(totalStake, payout, 'player-win', payout >= totalStake)
      playSound('win')
      return
    }

    if (showdown.outcome === 'dealer') {
      setPhase('settled')
      setTone('lose')
      setBanner(`Dealer wins · ${cardLabel(dealerCard)} beats ${cardLabel(playerCard)}`)
      recordResult(totalStake, 0, 'dealer-win', false)
      playSound('lose')
      return
    }

    // Tie state: settle optional Tie side bet immediately, then let player choose Go to War or Surrender
    const sideWin = showdown.sidePayout
    if (sideWin > 0) {
      creditReturn(sideWin, 'war', { result: 'tie-side' })
    }
    setPendingStake(stake)
    setInitialTotalStake(totalStake)
    setTieSidePayout(sideWin)
    setPhase('tie')
    setTone('tie')
    setBanner(
      sideWin > 0
        ? `Tie on ${playerCard.rank}s! Tie side bet paid ${formatCredits(sideWin)} — Go to War or Surrender.`
        : `Tie on ${playerCard.rank}s! Choose Go to War (2x stake) or Surrender (half stake back).`,
    )
    playSound('flip')
  }

  const goToWar = () => {
    if (phase !== 'tie' || pendingStake <= 0) return
    if (!placeStake(pendingStake, 'war')) return

    const totalStake = round2(initialTotalStake + pendingStake)
    const remaining = shoe.length >= 5 ? shoe : shuffle('war:tiebreak', buildDeck())
    // Burn 3 cards, then deal Player & Dealer war cards
    const playerWarCard = remaining[3]
    const dealerWarCard = remaining[4]
    setCards([playerWarCard, dealerWarCard])
    setRoundId((current) => current + 1)
    playSound('flip')

    const battle = settleCasinoWarBattle(playerWarCard.value, dealerWarCard.value, pendingStake)
    if (battle.won) {
      const warPayout = battle.payout
      const totalPayout = round2(warPayout + tieSidePayout)
      creditReturn(warPayout, 'war', { result: 'war-win' })
      setPhase('settled')
      setPendingStake(0)
      setTieSidePayout(0)
      setTone('win')
      setBanner(
        `War Victory! ${cardLabel(playerWarCard)} ${playerWarCard.value === dealerWarCard.value ? 'ties' : 'beats'} ${cardLabel(dealerWarCard)} · ${formatCredits(warPayout)} return`,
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
    setBanner(`Surrendered tie · ${formatCredits(refund)} (half stake) returned to your balance`)
    recordResult(initialTotalStake, totalPayout, 'surrender', totalPayout >= initialTotalStake)
    playSound('cashout')
  }

  const playerWinning =
    phase === 'settled' && tone === 'win'
  const dealerWinning =
    phase === 'settled' && tone === 'lose'
  const canAffordWar = balance >= pendingStake

  return (
    <GameWorkspace
      game="war"
      onPlay={dealShowdown}
      activeRound={phase === 'tie'}
      results={results}
      betDockChildren={
        <div className="space-y-2.5">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-xs text-slate-200 transition hover:border-gold-400/50">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={tieSideBet}
                disabled={phase === 'tie'}
                onChange={(e) => setTieSideBet(e.target.checked)}
                className="h-4 w-4 accent-gold-400"
              />
              <span className="font-semibold">Tie Side Bet</span>
            </span>
            <span className="rounded-md bg-gold-400/20 px-2 py-0.5 text-[11px] font-bold text-gold-400">
              11x
            </span>
          </label>
          <p className="text-[11px] leading-relaxed text-slate-400">
            Highest card wins (2 low → A high). On a Tie, double your stake to Go to War or
            Surrender for half your stake back.
          </p>
        </div>
      }
    >
      <PixiTableStage activeSeat={0}>
        <div className="relative z-10 flex min-h-[450px] flex-col items-center justify-between gap-5 p-5 sm:p-6">
          {/* Top Showdown Telemetry */}
          <div className="flex w-full max-w-2xl items-center justify-between rounded-2xl border border-white/10 bg-obsidian-950/70 px-4 py-3 backdrop-blur-md">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-300/80">
                Player Card
              </p>
              <p className="text-base font-black text-white">
                {phase === 'idle' ? 'Ready' : `${cards[0].rank} (${cards[0].suit})`}
              </p>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold uppercase tracking-[0.18em] ${
                phase === 'tie'
                  ? 'border-gold-400 bg-gold-400/20 text-gold-400 animate-pulse'
                  : 'border-white/15 bg-black/40 text-slate-300'
              }`}
            >
              <Swords className="h-3.5 w-3.5 text-gold-400" />
              {phase === 'tie' ? 'Tie · War Decision' : 'High Card Showdown'}
            </span>

            <div className="text-right">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-gold-400/85">
                Dealer Card
              </p>
              <p className="text-base font-black text-white">
                {phase === 'idle' ? 'Ready' : `${cards[1].rank} (${cards[1].suit})`}
              </p>
            </div>
          </div>

          {/* Center Player vs Dealer SVG Card Showdown */}
          <div className="grid w-full max-w-2xl grid-cols-[1fr_auto_1fr] items-center gap-4 sm:gap-8">
            <div className="flex flex-col items-center gap-2.5">
              <span className="rounded-full border border-emerald-400/35 bg-emerald-500/10 px-3 py-0.5 text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-200">
                Player
              </span>
              <CardDeckView
                key={`player-${roundId}-${cards[0].rank}-${cards[0].suit}`}
                rank={cards[0].rank}
                suit={cards[0].suit}
                winning={playerWinning || phase === 'tie'}
                className="w-24 sm:w-32"
              />
              <ChipStack value={25} count={phase === 'tie' ? 4 : 2} className="mt-1" />
            </div>

            <div className="flex flex-col items-center gap-2">
              <div
                className={`flex h-14 w-14 items-center justify-center rounded-full border-2 text-sm font-black tracking-widest shadow-xl ${
                  phase === 'tie'
                    ? 'border-gold-400 bg-gold-400/25 text-gold-400 shadow-[0_0_28px_rgba(245,196,81,0.5)]'
                    : 'border-white/20 bg-obsidian-950/85 text-slate-200'
                }`}
              >
                {phase === 'tie' ? 'TIE' : 'VS'}
              </div>
              <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                {phase === 'tie' ? 'War or Fold' : '2 → A'}
              </span>
            </div>

            <div className="flex flex-col items-center gap-2.5">
              <span className="rounded-full border border-gold-400/45 bg-gold-400/10 px-3 py-0.5 text-[11px] font-bold uppercase tracking-[0.2em] text-gold-400">
                Dealer
              </span>
              <CardDeckView
                key={`dealer-${roundId}-${cards[1].rank}-${cards[1].suit}`}
                rank={cards[1].rank}
                suit={cards[1].suit}
                winning={dealerWinning || phase === 'tie'}
                dealDelay={0.08}
                className="w-24 sm:w-32"
              />
              <div className="h-[34px]" aria-hidden="true" />
            </div>
          </div>

          {/* Crisp Tie Decision Controls + Round Outcome Banner */}
          <div className="flex w-full max-w-2xl flex-col items-center gap-3">
            {phase === 'tie' && (
              <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-gold-400/55 bg-gold-400/10 p-3 shadow-[0_0_30px_rgba(245,196,81,0.2)]">
                <button
                  type="button"
                  disabled={!canAffordWar}
                  onClick={goToWar}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-gold-400 to-amber-300 px-5 py-2.5 text-sm font-black text-obsidian-950 shadow-[0_0_20px_rgba(245,196,81,0.45)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Swords className="h-4 w-4" />
                  Go to War (2x stake · +{formatCredits(pendingStake)})
                </button>
                <button
                  type="button"
                  onClick={surrenderTie}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-obsidian-950/80 px-5 py-2.5 text-sm font-bold text-slate-100 transition hover:border-white/40 hover:bg-white/10"
                >
                  <Flag className="h-4 w-4 text-rose-300" />
                  Surrender (half stake back · {formatCredits(round2(pendingStake / 2))})
                </button>
              </div>
            )}

            <div
              className={`inline-flex items-center gap-2 rounded-full border px-5 py-2 text-xs font-semibold sm:text-sm ${
                tone === 'win'
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                  : tone === 'lose'
                    ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                    : tone === 'tie'
                      ? 'border-gold-400/65 bg-gold-400/20 text-amber-100'
                      : tone === 'surrender'
                        ? 'border-sky-300/45 bg-sky-500/15 text-sky-200'
                        : 'border-white/15 bg-black/35 text-slate-200'
              }`}
            >
              {tone === 'surrender' ? (
                <Shield className="h-4 w-4 shrink-0 text-sky-300" />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0 text-gold-400" />
              )}
              <span>{banner}</span>
            </div>
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}
