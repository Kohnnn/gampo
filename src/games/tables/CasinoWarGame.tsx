import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flag, Flame, Shield, Swords } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

const WAR_HOST_CUTIN = '/assets/games/hosts/host-blackjack-win.webp?v=2120'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-war') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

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

/** Sleek 3D gampo-card-flip reveal with luxury back-to-face flip & winning hand glow */
function CrispWarCard({
  card,
  highlight,
  side,
  turbo,
}: {
  card: WarCard
  highlight: 'win' | 'tie' | 'neutral'
  side: 'player' | 'dealer'
  turbo: boolean
}) {
  const red = card.suit === 'hearts' || card.suit === 'diamonds'
  const symbol = SUIT_SYMBOL[card.suit]
  const toneClass = red ? 'text-[#dc2626]' : 'text-[#0f172a]'
  const ringClass =
    highlight === 'win'
      ? side === 'player'
        ? 'card-3d-win-glow ring-2 ring-emerald-400 shadow-[0_0_30px_rgba(16,185,129,0.58)]'
        : 'ring-2 ring-rose-500 shadow-[0_0_30px_rgba(244,63,94,0.58)]'
      : highlight === 'tie'
        ? 'ring-2 ring-amber-300 shadow-[0_0_34px_rgba(251,191,36,0.68)]'
        : ''

  return (
    <div className="gampo-card-flip card-3d-stage relative h-[162px] w-[114px] shrink-0 [perspective:1100px] sm:h-[184px] sm:w-[130px]">
      <motion.div
        initial={
          turbo
            ? { opacity: 0.2, rotateY: 90, scale: 0.94 }
            : { opacity: 0, x: side === 'player' ? -28 : 28, y: -18, rotateY: side === 'player' ? -168 : 168, scale: 0.88 }
        }
        animate={{ opacity: 1, x: 0, y: 0, rotateY: 0, scale: 1 }}
        transition={turbo ? { duration: 0.14 } : { type: 'spring', stiffness: 250, damping: 21 }}
        style={{ transformStyle: 'preserve-3d' }}
        className="card-3d-deal relative h-full w-full [transform-style:preserve-3d]"
      >
        {/* Front Face */}
        <div
          aria-label={`${card.rank} of ${card.suit}`}
          style={{ backfaceVisibility: 'hidden' }}
          className={`absolute inset-0 flex select-none flex-col justify-between overflow-hidden rounded-[13px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] via-[#f8fafc] to-[#e9eef5] p-2.5 shadow-[0_20px_38px_rgba(0,0,0,0.58),inset_0_2px_0_#ffffff] sm:p-3 ${toneClass} ${ringClass}`}
        >
          <div className="flex flex-col items-start leading-none">
            <span className="text-[22px] font-black tracking-tight sm:text-[25px]">{card.rank}</span>
            <span className="mt-0.5 text-[16px] leading-none sm:text-[18px]">{symbol}</span>
          </div>
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="text-[54px] leading-none opacity-95 drop-shadow-[0_2px_4px_rgba(0,0,0,0.12)] sm:text-[62px]">
              {symbol}
            </span>
          </div>
          <div className="flex rotate-180 flex-col items-start self-end leading-none">
            <span className="text-[22px] font-black tracking-tight sm:text-[25px]">{card.rank}</span>
            <span className="mt-0.5 text-[16px] leading-none sm:text-[18px]">{symbol}</span>
          </div>
        </div>

        {/* Luxury Back Face (visible mid-flip) */}
        <div
          aria-hidden="true"
          style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
          className="absolute inset-0 overflow-hidden rounded-[13px] border-2 border-amber-300/80 bg-[#140e24] shadow-[0_18px_34px_rgba(0,0,0,0.58)]"
        >
          <img
            src="/assets/games/cards/card-back-lux.webp"
            alt=""
            className="h-full w-full object-cover"
            draggable={false}
          />
        </div>
      </motion.div>
    </div>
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
  const [warStreak, setWarStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [roundId, setRoundId] = useState(0)
  const [tone, setTone] = useState<OutcomeTone>('idle')
  const [banner, setBanner] = useState('Place a bet to deal Player vs Dealer')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [dockStake, setDockStake] = useState(10)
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
  const oddsMode = oddsModeStore((s) => s.mode)
  const winMult = oddsPayoutMultiplier(2, 0.972, oddsMode)
  const tieSideMult = oddsPayoutMultiplier(11, 0.972, oddsMode)
  const warWinMult = oddsPayoutMultiplier(3, 0.972, oddsMode)

  const hostMood: TableHostMood =
    phase === 'tie'
      ? 'tension'
      : tone === 'win'
        ? warStreak >= 3
          ? 'bigwin'
          : 'win'
        : tone === 'lose'
          ? 'bust'
          : 'idle'

  const hostCallout =
    phase === 'tie'
      ? 'GO TO WAR!'
      : tone === 'win'
        ? warStreak >= 3
          ? `${warStreak}× WAR STREAK!`
          : 'PLAYER TAKES IT!'
        : tone === 'lose'
          ? 'DEALER HIGH CARD'
          : tone === 'surrender'
            ? 'HALF BACK SAVED'
            : null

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

  const bumpStreak = (won: boolean) => {
    if (won) {
      setWarStreak((prev) => {
        const next = prev + 1
        setBestStreak((best) => Math.max(best, next))
        return next
      })
    } else {
      setWarStreak(0)
    }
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
    triggerHaptic('spinKick')
    playSound('deal')

    if (playerCard.value > dealerCard.value) {
      const payout = round2(stake * winMult)
      creditReturn(payout, 'war', { result: 'player' })
      setPhase('settled')
      setTone('win')
      bumpStreak(true)
      setBanner(`Player wins (${playerCard.rank} > ${dealerCard.rank}) · +${formatCredits(payout)}`)
      recordResult(totalStake, payout, 'player-win', payout >= totalStake)
      triggerHaptic('win')
      playSound('win')
      return
    }

    if (playerCard.value < dealerCard.value) {
      setPhase('settled')
      setTone('lose')
      bumpStreak(false)
      setBanner(`Dealer wins (${dealerCard.rank} > ${playerCard.rank})`)
      recordResult(totalStake, 0, 'dealer-win', false)
      playSound('lose')
      return
    }

    let sideWin = 0
    if (tieSideBet) {
      sideWin = round2(stake * tieSideMult)
      creditReturn(sideWin, 'war', { result: 'tie-side' })
      if (tieSideMult >= 10) {
        setCutIn({
          id: `war-tieside-${Date.now()}`,
          title: `${tieSideMult}× TIE CLASH HIT!`,
          subtitle: `Matched ${playerCard.rank}s · +${formatCredits(sideWin)}`,
          badge: 'WAR JACKPOT',
          mascotSrc: WAR_HOST_CUTIN,
          accentHex: '#fbbf24',
          secondaryHex: '#9f1239',
          durationMs: 900,
        })
      }
      if (tieSideMult >= getBigWinThreshold('war')) {
        setBigWin({ amount: sideWin, multiplier: tieSideMult })
      }
    }
    setPendingStake(stake)
    setInitialTotalStake(totalStake)
    setTieSidePayout(sideWin)
    setPhase('tie')
    setTone('tie')
    setBanner(
      sideWin > 0
        ? `Tie on ${playerCard.rank}s! Tie Side paid ${formatCredits(sideWin)} — Go to War or Surrender`
        : `Tie on ${playerCard.rank}s — GO TO WAR (2×) or Surrender (½ back)`,
    )
    triggerHaptic('scatter')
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
    triggerHaptic('allIn')
    playSound('flip')

    if (playerWarCard.value >= dealerWarCard.value) {
      const warPayout = round2(pendingStake * warWinMult)
      const totalPayout = round2(warPayout + tieSidePayout)
      creditReturn(warPayout, 'war', { result: 'war-win' })
      setPhase('settled')
      setPendingStake(0)
      setTieSidePayout(0)
      setTone('win')
      bumpStreak(true)
      setBanner(`War Victory (${playerWarCard.rank} vs ${dealerWarCard.rank}) · ${formatCredits(warPayout)}`)
      recordResult(totalStake, totalPayout, 'war-win', true)
      if (totalStake > 0 && round2(totalPayout / totalStake) >= getBigWinThreshold('war')) {
        setBigWin({ amount: totalPayout, multiplier: round2(totalPayout / totalStake) })
      }
      triggerHaptic('bigWin')
      playSound('bigwin')
    } else {
      const totalPayout = tieSidePayout
      setPhase('settled')
      setPendingStake(0)
      setTieSidePayout(0)
      setTone('lose')
      bumpStreak(false)
      setBanner(`Dealer wins War (${dealerWarCard.rank} > ${playerWarCard.rank})`)
      recordResult(totalStake, totalPayout, 'war-loss', totalPayout > totalStake)
      triggerHaptic('mineBoom')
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
    bumpStreak(false)
    setBanner(`Surrendered · ${formatCredits(refund)} returned`)
    recordResult(initialTotalStake, totalPayout, 'surrender', totalPayout >= initialTotalStake)
    triggerHaptic('cashout')
    playSound('cashout')
  }

  const playerWinning = phase === 'settled' && tone === 'win'
  const dealerWinning = phase === 'settled' && tone === 'lose'
  const canAffordWar = balance >= pendingStake

  useGameSpacebar(
    () => {
      if (bigWin) {
        setBigWin(null)
        return
      }
      if (phase === 'tie') {
        if (canAffordWar) goToWar()
        return
      }
      dealShowdown(readDockStake(10))
    },
    Boolean(bigWin) || phase !== 'tie' || canAffordWar,
    {
      onShiftTrigger: () => {
        if (phase === 'tie') surrenderTie()
      },
    },
  )

  return (
    <GameWorkspace
      game="war"
      onPlay={dealShowdown}
      activeRound={phase === 'tie'}
      results={results}
      supportsAuto={false}
      expectedMultiplier={winMult}
      turboMode={turboMode}
      stake={dockStake}
      onStakeChange={setDockStake}
      betDockChildren={
        <div className="space-y-2.5">
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2.5 text-xs text-[var(--text-primary)] transition hover:border-amber-400/50">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={tieSideBet}
                disabled={phase === 'tie'}
                onChange={(e) => setTieSideBet(e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
              <span className="font-bold">Tie Side Bet</span>
            </span>
            <span className="rounded bg-amber-400/20 px-2 py-0.5 text-[11px] font-black text-amber-300">
              {tieSideMult}×
            </span>
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={phase !== 'tie' || !canAffordWar}
              onClick={goToWar}
              className={`rounded-lg py-2 text-xs font-black transition disabled:cursor-not-allowed disabled:opacity-40 ${
                phase === 'tie'
                  ? 'bg-gradient-to-r from-orange-500 via-amber-400 to-rose-500 text-[#1a0d02] hover:brightness-110'
                  : 'border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
              }`}
            >
              Go to War
            </button>
            <button
              type="button"
              disabled={phase !== 'tie'}
              onClick={surrenderTie}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Surrender
            </button>
          </div>
        </div>
      }
    >
      {/* Luxury VIP Obsidian-Gold Dueling Felt Stage */}
      <div className="relative flex min-h-[490px] w-full flex-col items-center justify-between gap-4 overflow-x-clip overflow-y-hidden rounded-2xl border-2 border-amber-400/50 bg-[linear-gradient(110deg,#062d20_0%,#0a1822_46%,#150e1c_54%,#3b0c19_100%)] p-4 shadow-[inset_0_1px_0_rgba(254,240,138,0.32),inset_0_0_48px_rgba(0,0,0,0.55),0_24px_60px_rgba(0,0,0,0.65)] sm:p-6">
        {/* Luxury Double Obsidian-Gold Inner Table Trim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 rounded-xl border border-amber-300/25"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-emerald-400/60 via-amber-200 to-rose-400/60"
        />
        {/* Winning Side Overhead Spotlight Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: playerWinning || dealerWinning || phase === 'tie' ? 1 : 0,
            background: playerWinning
              ? 'radial-gradient(ellipse at 26% 52%, rgba(0,231,1,0.22) 0%, rgba(251,191,36,0.1) 42%, transparent 70%)'
              : dealerWinning
                ? 'radial-gradient(ellipse at 74% 52%, rgba(244,63,94,0.24) 0%, transparent 66%)'
                : phase === 'tie'
                  ? 'radial-gradient(ellipse at 50% 48%, rgba(251,191,36,0.24) 0%, transparent 68%)'
                  : 'none',
          }}
        />
        {/* Center Dueling Gold Divider Seam */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-gradient-to-b from-transparent via-amber-400/55 to-transparent"
        />

        {/* Top Row: Compact Live2D Dealer Host (Vance) + Live War Streak Counter + Recent Strip */}
        <div className="relative z-10 flex w-full flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Live2DTableHost hostId="blackjack" mood={hostMood} callout={hostCallout} compact />
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-black tabular-nums ${
                    warStreak > 0
                      ? 'border-amber-400/70 bg-amber-400/20 text-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.28)]'
                      : 'border-white/15 bg-black/35 text-slate-300'
                  }`}
                >
                  <Flame className={`h-3.5 w-3.5 ${warStreak > 0 ? 'text-orange-400' : 'text-slate-500'}`} />
                  War Streak: {warStreak}
                  {bestStreak > 1 && <span className="text-[10px] opacity-75">(Best {bestStreak})</span>}
                </span>
              </div>
              <span
                className={`max-w-[300px] truncate rounded-full border px-3 py-0.5 text-[11px] font-bold sm:max-w-[360px] ${
                  tone === 'win'
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                    : tone === 'lose'
                      ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                      : tone === 'tie'
                        ? 'border-amber-400/80 bg-amber-500/25 text-amber-200'
                        : 'border-white/15 bg-black/40 text-slate-200'
                }`}
              >
                {banner}
              </span>
            </div>
          </div>

          <div className="no-scrollbar flex min-h-[24px] items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-emerald-400 text-[#051a05]'
                    : 'border border-white/15 bg-black/40 text-slate-300'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Crisp "GO TO WAR!" Gold Clash Tension Banner (floating out-of-flow so cards never shift) */}
        <AnimatePresence>
          {phase === 'tie' && (
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: [0.97, 1.04, 1] }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.3 }}
              className="pointer-events-none absolute left-1/2 top-20 z-30 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-2xl border-2 border-yellow-100 bg-gradient-to-r from-amber-500/95 via-yellow-300/95 to-orange-500/95 px-6 py-2.5 text-[#1b0b02] shadow-[0_0_46px_rgba(251,191,36,0.85),inset_0_2px_0_rgba(255,255,255,0.75)]"
            >
              <Flame className="h-5 w-5 animate-pulse text-rose-700" />
              <span className="text-sm font-black uppercase tracking-[0.26em]">
                GO TO WAR! — GOLD CLASH
              </span>
              <Swords className="h-5 w-5 text-rose-700" />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Center 3D Card Showdown */}
        <div className="relative z-10 grid w-full max-w-2xl grid-cols-[1fr_auto_1fr] items-center gap-4 [perspective:1100px] sm:gap-8">
          <div className="flex flex-col items-center gap-3">
            <motion.span
              animate={playerWinning ? { scale: [1, 1.09, 1] } : { scale: 1 }}
              transition={{ duration: 0.45 }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-wider transition ${
                playerWinning
                  ? 'border-amber-200 bg-gradient-to-r from-emerald-500/30 to-amber-400/25 text-amber-100 shadow-[0_0_22px_rgba(0,231,1,0.5)]'
                  : 'border-emerald-400/55 bg-emerald-500/15 text-emerald-300'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              Player
              {playerWinning && (
                <span className="ml-1 rounded-full bg-[#00e701] px-1.5 py-0.5 text-[9px] font-black text-[#041407]">
                  WIN
                </span>
              )}
            </motion.span>
            <CrispWarCard
              key={`player-${roundId}-${cards[0].rank}-${cards[0].suit}`}
              card={cards[0]}
              side="player"
              highlight={phase === 'tie' ? 'tie' : playerWinning ? 'win' : 'neutral'}
              turbo={turboMode}
            />
          </div>

          <div className="flex flex-col items-center gap-2">
            <motion.div
              animate={phase === 'tie' ? { scale: [1, 1.15, 1], rotate: [0, -7, 7, 0] } : { scale: 1 }}
              transition={phase === 'tie' ? { repeat: Infinity, duration: 1.0 } : undefined}
              className={`grid h-16 w-16 place-items-center rounded-full border-2 text-sm font-black tracking-widest shadow-2xl ${
                phase === 'tie'
                  ? 'border-yellow-100 bg-gradient-to-br from-amber-400 via-orange-500 to-rose-600 text-white shadow-[0_0_32px_rgba(251,191,36,0.85)]'
                  : 'border-amber-400/50 bg-black/65 text-amber-200'
              }`}
            >
              {phase === 'tie' ? <Swords className="h-6 w-6" /> : 'VS'}
            </motion.div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-amber-200/75">
              2 → A
            </span>
          </div>

          <div className="flex flex-col items-center gap-3">
            <motion.span
              animate={dealerWinning ? { scale: [1, 1.09, 1] } : { scale: 1 }}
              transition={{ duration: 0.45 }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-wider transition ${
                dealerWinning
                  ? 'border-rose-300 bg-rose-500/30 text-rose-100 shadow-[0_0_22px_rgba(244,63,94,0.5)]'
                  : 'border-rose-400/55 bg-rose-500/15 text-rose-300'
              }`}
            >
              <Swords className="h-3.5 w-3.5" />
              Dealer
              {dealerWinning && (
                <span className="ml-1 rounded-full bg-rose-400 px-1.5 py-0.5 text-[9px] font-black text-[#1d050a]">
                  WIN
                </span>
              )}
            </motion.span>
            <CrispWarCard
              key={`dealer-${roundId}-${cards[1].rank}-${cards[1].suit}`}
              card={cards[1]}
              side="dealer"
              highlight={phase === 'tie' ? 'tie' : dealerWinning ? 'win' : 'neutral'}
              turbo={turboMode}
            />
          </div>
        </div>

        {/* Bottom Tie Action Controls (when in Tie state) */}
        <div className="relative z-10 flex min-h-[54px] items-center justify-center">
          {phase === 'tie' ? (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={!canAffordWar}
                onClick={goToWar}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-orange-500 px-6 py-2.5 text-xs font-black uppercase tracking-wider text-[#1a0d02] shadow-[0_0_28px_rgba(251,191,36,0.65)] transition hover:brightness-110 disabled:opacity-45"
              >
                <Swords className="h-4 w-4" />
                Go to War (+{formatCredits(pendingStake)})
              </button>
              <button
                type="button"
                onClick={surrenderTie}
                className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-black/45 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-white/10"
              >
                <Flag className="h-4 w-4 text-rose-400" />
                Surrender ({formatCredits(round2(pendingStake / 2))} back)
              </button>
            </div>
          ) : (
            <span className="rounded-full border border-white/10 bg-black/30 px-4 py-1 text-[11px] font-semibold text-slate-300">
              High card wins 2× · Tie unleashes Go to War or ½ Surrender
            </span>
          )}
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Go to War | Surrender when tied, or Deal when idle */}
      <div
        data-mobile-thumb-bar="war-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {phase === 'tie' ? (
          <>
            <button
              type="button"
              disabled={!canAffordWar}
              onClick={goToWar}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-500 via-amber-400 to-rose-500 px-3 py-2 text-xs font-black uppercase tracking-wider text-[#1a0d02] active:scale-[0.98] disabled:opacity-45"
            >
              <Swords className="h-4 w-4 shrink-0" />
              <span className="truncate">Go to War (+{formatCredits(pendingStake)})</span>
            </button>
            <button
              type="button"
              onClick={surrenderTie}
              className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-bold text-white active:scale-[0.98]"
            >
              <Flag className="h-3.5 w-3.5 text-rose-400" />
              <span>Surrender</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap')
                playSound('click')
                setTieSideBet((prev) => !prev)
              }}
              aria-pressed={tieSideBet}
              className={`min-h-[44px] shrink-0 rounded-xl border px-3 py-2 text-[11px] font-black transition active:scale-[0.97] ${
                tieSideBet
                  ? 'border-amber-400 bg-amber-400/20 text-amber-300'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              Tie {tieSideMult}×
            </button>
            <button
              type="button"
              onClick={() => dealShowdown(dockStake)}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Swords className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Deal · {formatCredits(round2(dockStake * (tieSideBet ? 2 : 1)))}
              </span>
            </button>
          </>
        )}
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="war"
        gameTitle="Casino War"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
