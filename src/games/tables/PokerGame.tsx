import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { ChipStack, PixiTableStage, PlayingCard } from '../../engines/table'
import { nextFloat, shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
// @ts-expect-error pokersolver ships without TypeScript declarations
import pokerSolver from 'pokersolver'

export type PokerSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export interface PokerCard {
  rank: string
  suit: PokerSuit
}

export type PokerStreet = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown'

interface BotSeat {
  id: number
  name: string
  avatar: string
  cards: PokerCard[]
  folded: boolean
  lastAction: string
  stack: number
  handName?: string
  isWinner?: boolean
}

const SUITS: PokerSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
const SHORT_SUIT: Record<PokerSuit, string> = { clubs: 'c', diamonds: 'd', hearts: 'h', spades: 's' }
const RANK_ORDER = '23456789TJQKA'

export const POKER_BOT_PROFILES = [
  { id: 0, name: 'Elena', avatar: '/assets/games/poker/poker-avatar-1.webp' },
  { id: 1, name: 'Marcus', avatar: '/assets/games/poker/poker-avatar-2.webp' },
  { id: 2, name: 'Sora', avatar: '/assets/games/poker/poker-avatar-3.webp' },
  { id: 3, name: 'Viktor', avatar: '/assets/games/poker/poker-avatar-4.webp' },
  { id: 4, name: 'Nadia', avatar: '/assets/games/poker/poker-avatar-5.webp' },
] as const

const STREETS: readonly PokerStreet[] = ['preflop', 'flop', 'turn', 'river', 'showdown']

function makeDeck(): PokerCard[] {
  return shuffle(
    'poker:deck',
    SUITS.flatMap((suit) => RANKS.map((rank) => ({ rank, suit }))),
  )
}

function toSolverCards(cards: readonly PokerCard[]): string[] {
  return cards.map((card) => `${card.rank === '10' ? 'T' : card.rank}${SHORT_SUIT[card.suit]}`)
}

function solveHand(cards: readonly PokerCard[]): { rank: number; name: string; descr?: string } {
  const solved = (
    pokerSolver as { Hand: { solve: (c: string[]) => { rank: number; name: string; descr?: string } } }
  ).Hand.solve(toSolverCards(cards))
  return solved
}

export function describePokerStrength(hero: readonly PokerCard[], board: readonly PokerCard[]): string {
  if (hero.length < 2) return 'Ready to Deal'
  const all = [...hero, ...board]
  if (all.length < 5) {
    const [a, b] = hero
    if (a.rank === b.rank) return `Pocket ${a.rank === 'T' ? '10' : a.rank}s`
    const suited = a.suit === b.suit
    const diff = Math.abs(RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank))
    if (suited && diff === 1) return 'Suited Connectors'
    if (suited) return 'Suited High Cards'
    if (a.rank === 'A' || b.rank === 'A') return 'Ace High'
    return 'Pre-Flop Hand'
  }
  try {
    const solved = solveHand(all)
    if (board.length < 5) {
      const suitCounts = new Map<PokerSuit, number>()
      all.forEach((c) => suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1))
      const hasFlushDraw = Array.from(suitCounts.values()).some((cnt) => cnt === 4) && !solved.name.includes('Flush')
      if (hasFlushDraw) return `${solved.name} · Flush Draw`
    }
    return solved.name
  } catch {
    return 'High Card'
  }
}

function CardRow({
  cards,
  hidden = false,
  size = 'md',
  turbo = false,
}: {
  cards: PokerCard[]
  hidden?: boolean
  size?: 'sm' | 'md'
  turbo?: boolean
}) {
  const widthClass = size === 'sm' ? 'w-10 sm:w-11' : 'w-14 sm:w-16'
  return (
    <div className="flex justify-center gap-1.5">
      {cards.map((card, i) => (
        <PlayingCard
          key={`${card.rank}-${card.suit}-${i}`}
          rank={card.rank === 'T' ? '10' : card.rank}
          suit={card.suit}
          faceUp={!hidden}
          dealDelay={turbo ? 0 : i * 0.06}
          turbo={turbo}
          className={widthClass}
        />
      ))}
    </div>
  )
}

export function PokerGame() {
  const [mode, setMode] = useState<'Practice Ring' | '6-Max SNG'>('Practice Ring')
  const [street, setStreet] = useState<PokerStreet>('idle')
  const [deck, setDeck] = useState<PokerCard[]>(() => makeDeck())
  const [hero, setHero] = useState<PokerCard[]>([])
  const [community, setCommunity] = useState<PokerCard[]>([])
  const [bots, setBots] = useState<BotSeat[]>(() =>
    POKER_BOT_PROFILES.map((p) => ({
      ...p,
      cards: [],
      folded: false,
      lastAction: 'Ready',
      stack: 500,
    })),
  )
  const [dealerSeat, setDealerSeat] = useState(5) // 0-4 bots, 5 = Hero
  const [pot, setPot] = useState(0)
  const [heroCommitted, setHeroCommitted] = useState(0)
  const [toCall, setToCall] = useState(0)
  const [raiseAmount, setRaiseAmount] = useState(20)
  const [heroTurn, setHeroTurn] = useState(false)
  const [heroWonShowdown, setHeroWonShowdown] = useState(false)
  const [message, setMessage] = useState('Place a practice blind stake to deal a 6-Max Hold’em hand')
  const [results, setResults] = useState<BetResult[]>([])

  const timerRef = useRef<number | null>(null)
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  const roundActive = street !== 'idle' && street !== 'showdown'
  const strengthBadge = useMemo(() => describePokerStrength(hero, community), [hero, community])
  const expectedMult = heroCommitted > 0 && pot > 0 ? Math.max(2, round2((pot * 0.96) / heroCommitted)) : 3.5

  const dealNewHand = (blindStake: number) => {
    if (roundActive || !placeStake(blindStake, 'poker')) return
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)

    const freshDeck = makeDeck()
    const nextHero = [freshDeck.shift()!, freshDeck.shift()!]
    const nextBots: BotSeat[] = POKER_BOT_PROFILES.map((profile, idx) => ({
      ...profile,
      cards: [freshDeck.shift()!, freshDeck.shift()!],
      folded: false,
      lastAction: idx === 0 ? `SB ${round2(blindStake / 2)}` : idx === 1 ? `BB ${blindStake}` : 'In Hand',
      stack: 500,
      handName: undefined,
      isWinner: false,
    }))

    const initialPot = round2(blindStake * 3.5)
    setDeck(freshDeck)
    setHero(nextHero)
    setBots(nextBots)
    setCommunity([])
    setDealerSeat((prev) => (prev + 1) % 6)
    setPot(initialPot)
    setHeroCommitted(blindStake)
    setToCall(blindStake)
    setRaiseAmount(Math.max(10, round2(blindStake * 2)))
    setStreet('preflop')
    setHeroTurn(true)
    setHeroWonShowdown(false)
    setMessage('Pre-Flop · Your action: Fold, Call, or Raise')
    playSound('deal')
  }

  const finishShowdown = (
    finalBoard: PokerCard[],
    finalBots: BotSeat[],
    finalPot: number,
    committed: number,
    heroFolded: boolean,
  ) => {
    const activeBots = finalBots.filter((b) => !b.folded)
    let heroPayout = 0
    let heroWinFlag = false
    let heroHandName = describePokerStrength(hero, finalBoard)

    if (!heroFolded) {
      try {
        const heroSolved = solveHand([...hero, ...finalBoard])
        heroHandName = heroSolved.name
        const evaluatedBots = activeBots.map((b) => ({
          id: b.id,
          solved: solveHand([...b.cards, ...finalBoard]),
        }))
        const bestRank = Math.max(heroSolved.rank, ...evaluatedBots.map((eb) => eb.solved.rank))
        const winningBotIds = new Set(evaluatedBots.filter((eb) => eb.solved.rank === bestRank).map((eb) => eb.id))
        const heroIsWinner = heroSolved.rank === bestRank
        const totalWinners = (heroIsWinner ? 1 : 0) + winningBotIds.size

        if (heroIsWinner) {
          heroWinFlag = true
          heroPayout = round2((finalPot * 0.96) / Math.max(1, totalWinners))
        }

        setBots(
          finalBots.map((b) => {
            const match = evaluatedBots.find((eb) => eb.id === b.id)
            return {
              ...b,
              handName: b.folded ? 'Folded' : match?.solved.name,
              isWinner: winningBotIds.has(b.id),
            }
          }),
        )
      } catch {
        heroWinFlag = true
        heroPayout = round2(finalPot * 0.5)
      }
    } else {
      setBots(finalBots)
    }

    if (heroPayout > 0) {
      creditReturn(heroPayout, 'poker', { street: 'showdown', hand: heroHandName })
    }

    const result: BetResult = {
      id: `poker-${Date.now()}`,
      game: 'poker',
      stake: committed,
      payout: heroPayout,
      net: round2(heroPayout - committed),
      multiplier: committed > 0 ? round2(heroPayout / committed) : 0,
      won: heroPayout > committed,
      createdAt: Date.now(),
      meta: { hand: heroHandName, folded: heroFolded, mode },
    }

    setResults((old) => [result, ...old].slice(0, 10))
    setCommunity(finalBoard)
    setStreet('showdown')
    setHeroTurn(false)
    setHeroWonShowdown(heroWinFlag)
    setToCall(0)
    setMessage(
      heroFolded
        ? 'You folded · Place a practice stake to deal the next hand'
        : heroWinFlag
          ? `Showdown Win! ${heroHandName} takes ${formatCredits(heroPayout)}`
          : `Showdown · Your ${heroHandName} was beaten`,
    )
    playSound(heroWinFlag ? 'bigwin' : 'lose')
  }

  const handleAction = (action: 'fold' | 'check-call' | 'raise') => {
    if (!heroTurn || !roundActive) return
    setHeroTurn(false)

    if (action === 'fold') {
      playSound('lose')
      finishShowdown(community, bots, pot, heroCommitted, true)
      return
    }

    const extraStake = action === 'raise' ? round2(raiseAmount) : round2(toCall)
    if (extraStake > 0) {
      if (!placeStake(extraStake, 'poker')) {
        setHeroTurn(true)
        return
      }
      playSound('chip')
    } else {
      playSound('click')
    }

    const nextCommitted = round2(heroCommitted + extraStake)
    setHeroCommitted(nextCommitted)
    setMessage('Opponents acting…')

    timerRef.current = window.setTimeout(() => {
      let botAddedPot = 0
      const updatedBots = bots.map((bot) => {
        if (bot.folded) return bot
        const r = nextFloat(`poker:bot:${bot.id}:${street}:${Date.now()}`)
        const foldChance = action === 'raise' ? 0.34 : 0.16
        if (r < foldChance) {
          return { ...bot, folded: true, lastAction: 'Fold' }
        }
        const botCall = extraStake > 0 ? extraStake : 0
        botAddedPot += botCall
        return {
          ...bot,
          lastAction: botCall > 0 ? `Call ${botCall}` : 'Check',
        }
      })

      const nextPot = round2(pot + extraStake + botAddedPot)
      setPot(nextPot)
      setBots(updatedBots)

      if (updatedBots.every((b) => b.folded)) {
        const winPot = round2(nextPot * 0.96)
        creditReturn(winPot, 'poker', { reason: 'all-bots-folded', street })
        const result: BetResult = {
          id: `poker-${Date.now()}`,
          game: 'poker',
          stake: nextCommitted,
          payout: winPot,
          net: round2(winPot - nextCommitted),
          multiplier: nextCommitted > 0 ? round2(winPot / nextCommitted) : 0,
          won: true,
          createdAt: Date.now(),
          meta: { reason: 'all-bots-folded', street },
        }
        setResults((old) => [result, ...old].slice(0, 10))
        setStreet('showdown')
        setHeroWonShowdown(true)
        setHeroTurn(false)
        setMessage(`All opponents folded! You collect ${formatCredits(winPot)}`)
        playSound('win')
        return
      }

      const nextDeck = [...deck]
      if (street === 'preflop') {
        const flop = [nextDeck.shift()!, nextDeck.shift()!, nextDeck.shift()!]
        setDeck(nextDeck)
        setCommunity(flop)
        setStreet('flop')
        const nextBet = nextFloat(`poker:bet:flop:${Date.now()}`) > 0.55 ? Math.max(10, round2(nextPot * 0.2)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.5)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `Flop dealt · Opponent leads ${formatCredits(nextBet)}` : 'Flop dealt · Checked to you')
        playSound('deal')
      } else if (street === 'flop') {
        const turnCard = nextDeck.shift()!
        setDeck(nextDeck)
        setCommunity([...community, turnCard])
        setStreet('turn')
        const nextBet = nextFloat(`poker:bet:turn:${Date.now()}`) > 0.55 ? Math.max(10, round2(nextPot * 0.25)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.5)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `Turn dealt · Facing ${formatCredits(nextBet)}` : 'Turn dealt · Check or Raise')
        playSound('deal')
      } else if (street === 'turn') {
        const riverCard = nextDeck.shift()!
        setDeck(nextDeck)
        setCommunity([...community, riverCard])
        setStreet('river')
        const nextBet = nextFloat(`poker:bet:river:${Date.now()}`) > 0.5 ? Math.max(10, round2(nextPot * 0.3)) : 0
        setToCall(nextBet)
        setRaiseAmount(Math.max(10, round2(nextPot * 0.6)))
        setHeroTurn(true)
        setMessage(nextBet > 0 ? `River dealt · Final action (${formatCredits(nextBet)} to call)` : 'River dealt · Final Check or Raise')
        playSound('deal')
      } else {
        finishShowdown(community, updatedBots, nextPot, nextCommitted, false)
      }
    }, turboMode ? 80 : 360)
  }

  const dock = (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1.5">
        {(['Practice Ring', '6-Max SNG'] as const).map((item) => (
          <button
            type="button"
            key={item}
            disabled={roundActive}
            onClick={() => setMode(item)}
            className={`rounded-lg border py-2 text-xs font-bold transition ${
              mode === item
                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            } disabled:opacity-40`}
          >
            {item}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <ChipStack value={25} count={Math.max(1, Math.min(5, Math.ceil(pot / 25)))} />
          <span>6-Max Hold’em</span>
        </div>
        <span className="font-extrabold text-[var(--accent-gold)] tabular-nums">{formatCredits(pot)}</span>
      </div>
      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
        Full 4-street Hold’em: Pre-Flop → Flop → Turn → River → Showdown against 5 practice opponents.
      </p>
    </div>
  )

  return (
    <GameWorkspace
      game="poker"
      onPlay={dealNewHand}
      results={results}
      betDockChildren={dock}
      activeRound={roundActive}
      supportsAuto={false}
      expectedMultiplier={expectedMult}
      turboMode={turboMode}
    >
      <div className="space-y-3">
        <PixiTableStage activeSeat={heroTurn ? 0 : null}>
          <div className="relative z-10 flex min-h-[470px] flex-col justify-between gap-4 p-4 sm:p-5">
            {/* Top Status & Street Progress Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.26em] text-[var(--accent-primary)]">
                  6-Max Texas Hold’em · {mode}
                </p>
                <h2 className="text-sm font-bold text-[var(--text-primary)] sm:text-base">{message}</h2>
              </div>
              <div className="flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-1 text-[10px] font-extrabold uppercase">
                {STREETS.map((s) => (
                  <span
                    key={s}
                    className={`rounded-full px-2.5 py-0.5 transition ${
                      street === s ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {s === 'preflop' ? 'Pre' : s}
                  </span>
                ))}
              </div>
            </div>

            {/* 5 Opponent Seats Around Top Arc of Oval Table */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
              {bots.map((bot, idx) => (
                <div
                  key={bot.id}
                  className={`relative flex flex-col items-center rounded-2xl border p-2 text-center transition ${
                    bot.isWinner
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 shadow-[0_0_20px_rgba(255,206,0,0.28)]'
                      : bot.folded
                        ? 'border-white/5 bg-[var(--bg-canvas)]/45 opacity-55'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)]/85'
                  }`}
                >
                  {dealerSeat === idx && (
                    <motion.span
                      layoutId="poker-dealer-button"
                      className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--accent-gold)] text-[10px] font-black text-[var(--bg-canvas)] shadow-md"
                      title="Dealer Button"
                    >
                      D
                    </motion.span>
                  )}
                  <img
                    src={bot.avatar}
                    alt={`${bot.name} avatar`}
                    className="h-11 w-11 rounded-full border-2 border-[var(--border)] object-cover shadow-md"
                    draggable={false}
                  />
                  <p className="mt-1 text-xs font-extrabold text-[var(--text-primary)]">{bot.name}</p>
                  <span className="mt-0.5 rounded bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--text-secondary)]">
                    {bot.handName ?? bot.lastAction}
                  </span>
                  {bot.cards.length > 0 && !bot.folded && (
                    <div className="mt-1.5">
                      <CardRow cards={bot.cards} hidden={street !== 'showdown'} size="sm" turbo={turboMode} />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Center Emerald Board + Pot Stack */}
            <div className="mx-auto w-full max-w-2xl rounded-3xl border border-[var(--accent-gold)]/30 bg-[#072b22]/85 p-4 shadow-[inset_0_2px_18px_rgba(0,0,0,0.45)]">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <ChipStack value={25} count={Math.max(1, Math.min(6, Math.ceil(pot / 25)))} />
                  <span className="font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Pot <strong className="ml-1 text-sm font-black text-[var(--accent-gold)] tabular-nums">{formatCredits(pot)}</strong>
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 px-3 py-1 text-[11px] font-extrabold text-[var(--accent-primary)]">
                  <Sparkles className="h-3 w-3" />
                  {strengthBadge}
                </span>
              </div>

              <div className="flex min-h-[106px] items-center justify-center gap-2">
                {community.length > 0 ? (
                  <CardRow cards={community} turbo={turboMode} />
                ) : (
                  Array.from({ length: 5 }, (_, slot) => (
                    <div
                      key={slot}
                      className="grid aspect-[0.714] w-14 place-items-center rounded-xl border border-dashed border-white/15 bg-black/20 text-[10px] font-bold text-white/25 sm:w-16"
                    >
                      {slot < 3 ? 'FLOP' : slot === 3 ? 'TURN' : 'RIVER'}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Hero Seat */}
            <div className="flex flex-col items-center gap-2">
              <div
                className={`relative flex items-center gap-4 rounded-2xl border px-5 py-2.5 transition ${
                  heroWonShowdown
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 shadow-[0_0_24px_rgba(0,231,1,0.28)]'
                    : heroTurn
                      ? 'border-[var(--accent-gold)] bg-[var(--bg-canvas)]/90 shadow-[0_0_22px_rgba(255,206,0,0.22)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/85'
                }`}
              >
                {dealerSeat === 5 && (
                  <motion.span
                    layoutId="poker-dealer-button"
                    className="absolute -right-2 -top-2 grid h-6 w-6 place-items-center rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--accent-gold)] text-[10px] font-black text-[var(--bg-canvas)] shadow-md"
                    title="Dealer Button"
                  >
                    D
                  </motion.span>
                )}
                <div className="text-left">
                  <p className="text-xs font-black text-[var(--text-primary)]">You (Hero)</p>
                  <p className="text-[11px] font-bold text-[var(--accent-primary)]">{strengthBadge}</p>
                  {heroCommitted > 0 && (
                    <p className="text-[10px] text-[var(--text-muted)] tabular-nums">In pot: {formatCredits(heroCommitted)}</p>
                  )}
                </div>
                {hero.length > 0 ? (
                  <CardRow cards={hero} turbo={turboMode} />
                ) : (
                  <div className="flex gap-1.5">
                    {[0, 1].map((i) => (
                      <img
                        key={i}
                        src="/assets/games/cards/card-back-lux.webp"
                        alt="Hero card slot"
                        className="aspect-[0.714] w-14 rounded-lg border border-[#d2ae58]/70 object-cover opacity-80"
                        draggable={false}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </PixiTableStage>

        {/* Crisp Fold / Check / Call / Raise Action Dock */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 shadow-xl">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleAction('fold')}
              disabled={!heroTurn}
              className="rounded-xl border border-[var(--accent-danger)]/60 bg-[var(--accent-danger)]/15 px-5 py-2.5 text-sm font-extrabold text-[#ff8fa3] transition hover:bg-[var(--accent-danger)] hover:text-white disabled:opacity-35"
            >
              Fold
            </button>
            <button
              type="button"
              onClick={() => handleAction('check-call')}
              disabled={!heroTurn || (toCall > 0 && balance < toCall)}
              className="rounded-xl bg-[var(--accent-secondary)] px-5 py-2.5 text-sm font-extrabold text-white transition hover:brightness-110 disabled:opacity-35"
            >
              {toCall > 0 ? `Call ${formatCredits(toCall)}` : 'Check'}
            </button>
            <button
              type="button"
              onClick={() => handleAction('raise')}
              disabled={!heroTurn || balance < raiseAmount}
              className="rounded-xl bg-[var(--accent-primary)] px-5 py-2.5 text-sm font-black text-[var(--accent-primary-ink)] transition hover:brightness-110 disabled:opacity-35"
            >
              Raise {formatCredits(raiseAmount)}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="range"
              aria-label="Raise amount"
              min={Math.max(10, toCall || 10)}
              max={Math.max(50, Math.min(balance || 500, Math.max(pot * 2, 200)))}
              step={5}
              value={raiseAmount}
              onChange={(e) => setRaiseAmount(Number(e.target.value))}
              disabled={!heroTurn}
              className="w-28 accent-[var(--accent-primary)] sm:w-36"
            />
            {[
              { label: '½ Pot', val: Math.max(10, Math.round(pot / 2)) },
              { label: 'Pot', val: Math.max(20, Math.round(pot)) },
              { label: '2× Pot', val: Math.max(40, Math.round(pot * 2)) },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={!heroTurn}
                onClick={() => setRaiseAmount(Math.min(Math.max(10, balance), preset.val))}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </GameWorkspace>
  )
}

export default PokerGame
